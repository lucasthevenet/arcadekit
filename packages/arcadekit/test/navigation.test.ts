import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema, pipe } from "effect"
import { Node } from "arcadekit"
import { Resource, World } from "arcadekit/ecs"
import { Vec2 } from "arcadekit/math"
import { Nav, Steering } from "arcadekit/navigation"
import { Story } from "arcadekit/testing"

const p = Vec2.make
const box = (x: number, y: number) => [p(x, y), p(x + 1, y), p(x + 1, y + 1), p(x, y + 1)]
const encode = Schema.encodeSync(Nav.searchSchema)
const decode = Schema.decodeUnknownSync(Nav.searchSchema)
const roundTrip = (state: Nav.Search) => decode(JSON.parse(JSON.stringify(encode(state))))

it("terrain costs apply on entry, equal routes break ties in map order and corners stay solid", () => {
  const rows = [[1, 1, 1], [1, 9, 1], [1, 1, 1]]
  const surface = Nav.grid(rows)
  rows[0]![1] = 0
  const path = Nav.findPath(surface, p(0, 1), p(2, 1))
  assert.equal(path._tag, "Found")
  assert.equal(path.cost, 4)
  assert.deepEqual(path.path, [p(0, 1), p(0, 0), p(1, 0), p(2, 0), p(2, 1)])
  assert.ok(Object.isFrozen(path) && Object.isFrozen(path.path) && Object.isFrozen(path.path[0]))
  assert.deepEqual(roundTrip(path), path)
  const through = Nav.grid([[8, 1], [1, 2]], { diagonal: true })
  const direct = Nav.findPath(through, Vec2.zero, Vec2.one)
  assert.equal(direct._tag, "Found")
  assert.equal(direct.cost, 2.8)
  const corner = Nav.update(through, [{ x: 1, y: 0, cost: 0 }])
  const around = Nav.findPath(corner, Vec2.zero, Vec2.one)
  assert.equal(around._tag, "Found")
  assert.deepEqual(around.path, [Vec2.zero, Vec2.unitY, Vec2.one])
  assert.equal(around.cost, 3)
})

it("an edit invalidates no existing branch, including searches restored from a checkpoint", () => {
  const surface = Nav.grid([[1, 1, 1], [1, 0, 0]])
  const from = { x: 0, y: 0 }, to = p(2, 0)
  const job = pipe(Nav.start(surface, from, to), Nav.advance(1))
  from.x = 2
  assert.equal(job._tag, "Searching")
  const closed = Nav.update(surface, [{ x: 1, y: 0, cost: 3 }, { x: 1, y: 0, cost: 0 }])
  assert.equal(surface.rows[1], closed.rows[1])
  assert.ok(Object.isFrozen(closed) && Object.isFrozen(closed.rows[0]))
  const blocked = Nav.findPath(closed, Vec2.zero, to)
  assert.deepEqual(blocked, { _tag: "Unreachable", reason: "Disconnected", expanded: 2 })
  assert.deepEqual(roundTrip(blocked), blocked)
  assert.equal(Nav.advance(job, 0), job)
  const branch = Nav.advance(job, 1)
  const complete = Nav.advance(job, 5)
  assert.equal(complete._tag, "Found")
  assert.equal(complete.cost, 2)
  assert.deepEqual(Nav.advance(branch, 1), complete)
  assert.deepEqual(Nav.advance(roundTrip(job), 2), complete)
  assert.equal(Nav.advance(complete, 1), complete)
  assert.deepEqual(Nav.explored(job), [Vec2.zero])
  assert.throws(() => decode({ ...encode(job), expanded: 3 }))
  assert.throws(() => decode({ ...encode(job), expanded: 1000000 }))
  assert.throws(() => Nav.advance({ ...job }, 1))
})

it("blocked or missing endpoints, no movement, and malformed requests", () => {
  const map = Nav.grid([[1, -0]])
  assert.equal(map.rows[0]![1], 0)
  assert.deepEqual(Nav.findPath(map, Vec2.zero, Vec2.zero), { _tag: "Found", path: [Vec2.zero], expanded: 0, cost: 0 })
  for (const cell of [Vec2.unitX, p(-1, 0), p(0, 0.5), p(0, 1), p(2, 0)]) {
    assert.equal(Nav.walkable(map, cell), false)
    assert.deepEqual(Nav.start(map, cell, Vec2.zero), { _tag: "Unreachable", reason: "Start", expanded: 0 })
    assert.deepEqual(Nav.start(map, Vec2.zero, cell), { _tag: "Unreachable", reason: "Goal", expanded: 0 })
  }
  for (const rows of [[], [[]], [[1], [1, 2]], [[NaN]], [[-1]], [[1.5]], [[Number.MAX_SAFE_INTEGER]]]) {
    assert.throws(() => Nav.grid(rows), RangeError)
  }
  assert.throws(() => Nav.update(map, [{ x: 2, y: 0, cost: 1 }]), RangeError)
  assert.throws(() => Nav.update(map, [{ x: 0, y: 0, cost: -1 }]), RangeError)
  assert.throws(() => Nav.walkable(map, { x: NaN, y: 0 }))
  for (const n of [-1, 0.5, NaN, Infinity]) assert.throws(() => Nav.advance(Nav.start(map, Vec2.zero, Vec2.one), n))
})

// Independent shortest paths by repeated relaxation. No heuristic or queue.
function reference(rows: number[][], diagonal: boolean) {
  const best = rows.map(row => row.map(() => Infinity))
  best[0]![0] = 0
  let changed = true
  while (changed) {
    changed = false
    for (const [y, row] of rows.entries()) for (const [x, weight] of row.entries()) {
      if (!weight) continue
      for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) {
        if (!rows[j]?.[i]) continue
        const corner = i !== x && j !== y
        if (corner && (!diagonal || !rows[j]![x] || !row[i])) continue
        const candidate = best[j]![i]! + weight * (corner ? 14 : 10)
        if (candidate < best[y]![x]!) {
          best[y]![x] = candidate
          changed = true
        }
      }
    }
  }
  return best.at(-1)!.at(-1)! / 10
}

it("A* and arbitrary slices agree with exhaustive relaxation across 200 seeded maps", () => {
  let seed = 461
  const draw = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  for (let i = 0; i < 200; i++) {
    const rows = Array.from({ length: 8 }, () => Array.from({ length: 11 }, () => Math.max(0, (draw() >>> 29) - 1)))
    rows[0]![0] = rows[7]![10] = 1
    const diagonal = i % 2 === 0
    const surface = Nav.grid(rows, { diagonal })
    const search = Nav.start(surface, Vec2.zero, p(10, 7))
    let state = search
    while (state._tag === "Searching") {
      const budget = draw() % 9 + 1, prior = state.expanded
      state = Nav.advance(state, budget)
      assert.ok(state.expanded > prior && state.expanded <= prior + budget && state.expanded <= 88)
      if (state._tag === "Searching") assert.equal(state.expanded, prior + budget)
    }
    assert.deepEqual(Nav.advance(search, 88), state)
    assert.deepEqual(Nav.findPath(surface, Vec2.zero, p(10, 7)), state)
    assert.equal(state._tag === "Found" ? state.cost : Infinity, reference(rows, diagonal))
    if (state._tag === "Found") {
      let cost = 0
      for (const [j, b] of state.path.entries()) {
        if (!j) continue
        const a = state.path[j - 1]!
        assert.ok(Nav.walkable(surface, b))
        const d = Vec2.distance(a, b)
        assert.ok(d === 1 || (diagonal && d === Math.SQRT2))
        if (d !== 1) assert.ok(rows[a.y]![b.x] && rows[b.y]![a.x])
        cost += (d === 1 ? 10 : 14) * rows[b.y]![b.x]!
      }
      assert.equal(state.cost, cost / 10)
    }
  }
})

it("mesh portals pull a straight path, wrap an inside corner and preserve exact endpoints", () => {
  const first = box(0, 0)
  const mesh = Nav.mesh([first, box(1, 0).reverse(), box(2, 0), box(2, 1), box(2, 2), box(3, 3)])
  first.length = 0
  const a = p(0.5, 0.5), b = p(2.5, 2.5)
  for (const [from, to, expected] of [
    [a, p(0.75, 0.5), [a, p(0.75, 0.5)]],
    [a, p(3, 0.75), [a, p(3, 0.75)]],
    [a, b, [a, p(2, 1), b]],
    [b, a, [b, p(2, 1), a]],
    [p(1, 1), p(2, 2), [p(1, 1), p(2, 1), p(2, 2)]],
    [p(2, 0.5), p(2, 3), [p(2, 0.5), p(2, 3)]]
  ] as const) {
    const path = Nav.findPath(mesh, from, to)
    assert.equal(path._tag, "Found")
    assert.deepEqual(path.path, expected)
    assert.deepEqual(Nav.advance(roundTrip(Nav.advance(Nav.start(mesh, from, to), 2)), 20), path)
  }
  assert.deepEqual(Nav.findPath(mesh, a, p(3.5, 3.5)), { _tag: "Unreachable", reason: "Disconnected", expanded: 5 })
  assert.equal(Nav.walkable(mesh, p(1.5, 1.5)), false)
  assert.equal(Nav.walkable(mesh, p(0, 0)), true)
  assert.throws(() => Nav.mesh([]))
  assert.throws(() => Nav.mesh([box(0, 0), box(0.5, 0.5)]))
  assert.throws(() => Nav.mesh([[p(0, 0), p(2, 0), p(1, 0)]]))
  assert.throws(() => Nav.mesh([[p(0, 0), p(2, 0), p(1, 1), p(2, 2), p(0, 2)]]))
  assert.throws(() => Nav.mesh([[p(0, 0), p(1, 1), p(0, 1), p(1, 0)]]))
})

it("triangles connect across complete edges and measure the pulled route in world units", () => {
  const map = Nav.mesh([
    [p(0, 0), p(4, 0), p(0, 4)],
    [p(0, 4), p(4, 4), p(4, 0)],
    [p(4, 1), p(6, 2), p(4, 3)]
  ])
  const a = p(1, 1), b = p(3, 3)
  assert.deepEqual(Nav.findPath(map, a, b), { _tag: "Found", expanded: 2, path: [a, b], cost: Math.sqrt(8) })
  assert.deepEqual(Nav.findPath(map, a, p(5, 2)), { _tag: "Unreachable", expanded: 2, reason: "Disconnected" })
  assert.throws(() => Nav.mesh([[p(0, 0), p(1, 1), p(0, 1), p(0, 0)]]))
})

it("following a corridor boundary keeps the fixed coordinate exactly on the mesh", () => {
  const map = Nav.mesh([box(4, 6), box(5, 6), box(5, 5)])
  const start = p(4, 6)
  const result = Nav.findPath(map, start, p(5.5, 5.5))
  assert.equal(result._tag, "Found")
  assert.deepEqual(result.path, [start, p(5, 6), p(5.5, 5.5)])
  for (let i = 0; i < 40; i++) {
    const move = Steering.follow(start, result.path, 0, i / 40)
    assert.equal(move.position.y, 6)
    assert.equal(Nav.walkable(map, move.position), true)
  }
})

it.effect("a game can branch and resume an in-flight search stored as an ECS resource", () => Effect.gen(function*() {
  const map = Nav.grid([[1, 1, 1], [0, 0, 1], [1, 1, 1]])
  const route = Resource.make("Route", Nav.searchSchema, () => Nav.start(map, Vec2.zero, p(0, 2)))
  const Sea = World.define({ components: [], resources: [route] })
  class Patrol extends Node.Service<Patrol>()("Patrol", {
    make: Effect.fnUntraced(function*() {
      const sea = yield* World.add("Sea", Sea)
      yield* Node.process(sea.change(world => world.setResource(route, Nav.advance(world.resource(route), 2))))
      return { route: Effect.map(sea.view, world => world.resource(route)) }
    })
  }) {}
  const Game = Node.simulation(Patrol)
  const live = yield* Story.simulate(Game)
  live.tick()
  const saved = live.checkpoint()
  const replay = yield* Story.simulate(Game)
  replay.restore(saved)
  for (let i = 0; i < 4; i++) {
    live.tick()
    replay.tick()
    assert.equal(live.checkpoint(), replay.checkpoint())
  }
  assert.equal(live.read(patrol => patrol.route)._tag, "Found")
  const again = yield* Story.simulate(Game)
  again.restore(saved)
  assert.equal(again.checkpoint(), saved)
}))

it("steering slows near a goal and consumes a distance budget across repeated points and turns", () => {
  assert.deepEqual(Steering.seek(Vec2.zero, p(3, 4), 5), p(3, 4))
  assert.deepEqual(Steering.seek(Vec2.one, Vec2.one, 5), Vec2.zero)
  assert.deepEqual(Steering.arrive(Vec2.zero, Vec2.unitX, 6, 3), p(2, 0))
  assert.deepEqual(Steering.arrive(Vec2.zero, p(8, 0), 6, 3), p(6, 0))
  const path = [Vec2.zero, Vec2.unitX, Vec2.unitX, Vec2.one]
  const first = Steering.follow(Vec2.zero, path, 0, 1.75)
  assert.deepEqual(first, { position: p(1, 0.75), next: 3, arrived: false })
  assert.deepEqual(Steering.follow(first.position, path, first.next, 10), { position: Vec2.one, next: 4, arrived: true })
  assert.deepEqual(Steering.follow(Vec2.zero, [], 0, 0), { position: Vec2.zero, next: 0, arrived: true })
  assert.throws(() => Steering.arrive(Vec2.zero, Vec2.zero, -1, 1))
  assert.throws(() => Steering.arrive(Vec2.zero, Vec2.zero, 1, 0))
  assert.throws(() => Steering.follow(Vec2.zero, [], 1, 1))
  assert.throws(() => Steering.follow(Vec2.zero, [], 0, Infinity))
})

it("a unit goes in straight lines that its radius can pass, and a point cuts closer", () => {
  const map = Nav.grid([[1, 1, 1, 1, 1, 1], [1, 0, 1, 1, 1, 1]])
  const go = (radius: number) => Nav.findPath(map, Vec2.zero, p(5, 1), { radius })
  // The corner of the wall is 0.196 from the straight line.
  for (const [radius, ...path] of [
    [0.19, Vec2.zero, p(5, 1)], [0.2, Vec2.zero, p(1, 0), p(5, 1)], [0.4, Vec2.zero, p(2, 0), p(5, 1)]
  ] as const) {
    const found = go(radius)
    assert.equal(found._tag, "Found")
    assert.deepEqual(found.path, path)
    const length = path.slice(1).reduce((sum, b, i) => sum + Vec2.distance(path[i]!, b), 0)
    assert.ok(Math.abs(found.cost - length) < 1e-9)
  }
  // Wider than a cell: no room beside a wall or the edge of the map.
  assert.deepEqual(go(0.6), { _tag: "Unreachable", reason: "Start", expanded: 0 })
  assert.equal(Nav.walkable(map, p(3, 0)), true)
  assert.equal(Nav.walkable(map, p(3, 0), { radius: 0.5 }), true)
  assert.equal(Nav.walkable(map, p(3, 0), { radius: 0.6 }), false)
})

it("a straight line never costs more than the cells it skips, and cost is length times ground", () => {
  const field = Nav.grid(["......", ".9999.", ".9999.", "......"].map(row => Array.from(row, c => c === "." ? 1 : 9)))
  const around = Nav.findPath(field, p(0, 0), p(5, 3), { radius: 0.4 })
  assert.equal(around._tag, "Found")
  assert.deepEqual(around.path, [p(0, 0), p(4, 0), p(5, 1), p(5, 3)])
  assert.ok(Math.abs(around.cost - (6 + Math.SQRT2)) < 1e-9)
  // Straight on it would be 8.49, half of it over the 9.
  const corner = Nav.findPath(Nav.grid([[3, 9], [2, 9]]), Vec2.zero, Vec2.one, { radius: 0.4 })
  assert.equal(corner._tag, "Found")
  assert.deepEqual(corner.path, [Vec2.zero, p(0, 1), Vec2.one])
  assert.equal(corner.cost, 8)
  const even = Nav.findPath(Nav.grid([[7, 7, 7], [7, 7, 7]]), Vec2.zero, p(2, 1), { radius: 0 })
  assert.equal(even._tag, "Found")
  assert.ok(Math.abs(even.cost - 7 * Math.sqrt(5)) < 1e-9)
})

it("a line enters no cell between its ends that is dearer than the cheapest one it replaces", () => {
  // Straight from (0, 0) to (3, 1) is cheaper than the cells, but it crosses the 2. The step onto the 2 is one of the route.
  const found = Nav.findPath(Nav.grid([[1, 2, 1, 1, 1], [1, 3, 1, 1, 1], [1, 1, 1, 3, 1]]), Vec2.zero, p(4, 2), { radius: 0.4 })
  assert.equal(found._tag, "Found")
  assert.deepEqual(found.path, [Vec2.zero, p(1, 0), p(3, 1), p(4, 2)])
})

it("a unit slides along a wall, and a large one that was pushed into it can leave", () => {
  const map = Nav.grid(Array.from({ length: 9 }, () => [1, 1, 1, 1, 0]))
  for (let i = 0; i <= 100; i++) {
    const at = p(2, 2 + i / 25)
    const found = Nav.findPath(map, at, p(2, 2), { radius: 1.5 })
    assert.equal(found._tag, "Found")
    assert.deepEqual(found.path, i ? [at, p(2, 2)] : [at])
  }
  const pushed = Nav.findPath(map, p(2.3, 4), p(2, 2), { radius: 1.5 })
  assert.equal(pushed._tag, "Found")
  assert.deepEqual(pushed.path, [p(2.3, 4), p(2, 4), p(2, 2)])
  // The goal is a cell with room for all of it.
  assert.deepEqual(Nav.findPath(map, p(2, 4), p(3, 4), { radius: 1.5 }), { _tag: "Unreachable", reason: "Goal", expanded: 0 })
})

it("a point does not slip through a corner where two walls touch", () => {
  const found = Nav.findPath(Nav.grid([[1, 0, 1], [1, 1, 1]]), Vec2.zero, p(2, 0), { radius: 0 })
  assert.equal(found._tag, "Found")
  assert.deepEqual(found.path, [Vec2.zero, p(0, 1), p(2, 1), p(2, 0)])
})

it("a large unit goes around a passage that is too narrow for it", () => {
  const map = Nav.grid(["........", "........", "........", "#.##...#", "........", "........", "........"]
    .map(row => Array.from(row, c => c === "#" ? 0 : 1)))
  for (const [radius, ...path] of [
    [0.5, p(1, 1), p(1, 5)], [1, p(1, 1), p(4, 1), p(5, 3), p(4, 5), p(1, 5)]
  ] as const) {
    const found = Nav.findPath(map, p(1, 1), p(1, 5), { radius })
    assert.equal(found._tag, "Found")
    assert.deepEqual(found.path, path)
  }
})

it("a unit does not clip a wall on the way to its first cell", () => {
  const start = (row: number[]) => Nav.findPath(Nav.grid([[1, 1, 1], row, [1, 1, 1], [1, 1, 1]]), p(1.7, 2.2), p(1, 2), { radius: 0.7 })
  assert.equal(start([1, 1, 1])._tag, "Found")
  // It touches the wall now, and on the way to the only center with room it would cut the corner.
  assert.deepEqual(start([1, 1, 0]), { _tag: "Unreachable", reason: "Start", expanded: 0 })
})

it("a line that is almost upright or almost level is priced and tested like one that is", () => {
  const swamp = Nav.grid([[1, 1, 1], [1, 1, 1], [1, 9, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]])
  const door = Nav.grid([[1, 0, 1], [1, 1, 1]])
  for (const off of [0, 1e-16, 5e-324, 1e-308]) {
    const around = Nav.findPath(swamp, p(1 - off, 0), p(1, 6), { radius: 0.4 })
    assert.equal(around._tag, "Found")
    assert.deepEqual(around.path, [p(1 - off, 0), p(0, 2), p(1, 6)])
    const under = Nav.findPath(door, p(0, off), p(2, 0), { radius: 0.4 })
    assert.equal(under._tag, "Found")
    assert.deepEqual(under.path.slice(-3), [p(0, 1), p(2, 1), p(2, 0)])
  }
  // Two cells of 9 touch this diagonal only at a corner, so it does not enter them.
  const past = Nav.findPath(Nav.grid([[1, 9, 1], [1, 1, 1], [1, 1, 1]]), Vec2.zero, p(2, 2), { radius: 0.4 })
  assert.equal(past._tag, "Found")
  assert.deepEqual(past.path, [Vec2.zero, p(2, 2)])
})

it("a large unit against a wall or the edge of the map goes to the nearest cell with room, and a unit in a wall has none", () => {
  const open = (size: number) => Nav.grid(Array.from({ length: size }, () => Array.from({ length: size }, () => 1)))
  const far = Nav.findPath(open(9), p(0, 4), p(5, 4), { radius: 2.5 })
  assert.equal(far._tag, "Found")
  assert.deepEqual(far.path, [p(0, 4), p(2, 4), p(5, 4)])
  const edge = Nav.findPath(open(5), p(0.2, 2), p(3, 2), { radius: 1 })
  assert.equal(edge._tag, "Found")
  assert.deepEqual(edge.path, [p(0.2, 2), p(1, 2), p(3, 2)])
  assert.deepEqual(Nav.findPath(Nav.grid([[1, 1, 1], [1, 0, 1], [1, 1, 1]]), Vec2.one, Vec2.zero, { radius: 0.4 }),
    { _tag: "Unreachable", reason: "Start", expanded: 0 })
})

it("a unit starts where it stands, and saves its radius with the search", () => {
  const map = Nav.grid(Array.from({ length: 4 }, () => [1, 1, 1, 1, 1, 1]))
  const at = p(1.4, 1.2), unit = { radius: 0.4 }
  const job = Nav.advance(Nav.start(map, at, p(5, 3), unit), 1)
  assert.equal(job._tag, "Searching")
  unit.radius = 9
  assert.deepEqual(job.unit, { radius: 0.4 })
  const found = Nav.advance(job, 24)
  assert.equal(found._tag, "Found")
  assert.deepEqual(found.path, [at, p(5, 3)])
  assert.deepEqual(Nav.advance(roundTrip(job), 24), found)
  assert.deepEqual(Nav.start(map, at, p(5, 3)), { _tag: "Unreachable", reason: "Start", expanded: 0 })
  // A wall went up beside it. It backs off to the center of its cell first.
  const tight = Nav.findPath(Nav.update(map, [{ x: 2, y: 1, cost: 0 }]), at, p(5, 3), { radius: 0.4 })
  assert.equal(tight._tag, "Found")
  assert.deepEqual(tight.path[1], p(1, 1))
  for (const radius of [-1, NaN, Infinity]) assert.throws(() => Nav.start(map, at, at, { radius }), RangeError)
  const mesh = Nav.mesh([box(0, 0), box(1, 0)])
  // @ts-expect-error a mesh leaves room for the radius itself
  assert.throws(() => Nav.start(mesh, p(0.5, 0.5), p(1.5, 0.5), { radius: 0.4 }), RangeError)
  assert.throws(() => decode({ ...encode(Nav.start(mesh, p(0.5, 0.5), p(1.5, 0.5))), unit: { radius: 0.4 } }))
})

it.effect("a guard asks again from between two cells, and a replay walks the same way", () => Effect.gen(function*() {
  const map = Nav.grid(["........", "..##....", "..##.##.", "........"].map(row => Array.from(row, c => c === "#" ? 0 : 1)))
  const body = { radius: 0.4 }
  class Guard extends Node.Service<Guard>()("Guard", {
    make: Effect.fnUntraced(function*() {
      const position = yield* Node.state(Vec2.zero)
      const next = yield* Node.state(0)
      const route = yield* Node.state<Nav.Search>(Nav.start(map, Vec2.zero, p(7, 3), body), { schema: Nav.searchSchema })
      yield* Node.process(Effect.gen(function*() {
        if ((yield* Node.tick) === 40) {
          yield* route.set(Nav.start(map, yield* position.get, p(7, 0), body))
          yield* next.set(0)
        }
        yield* route.update(search => Nav.advance(search, 8))
        const found = yield* route.get
        if (found._tag !== "Found") return
        const step = Steering.follow(yield* position.get, found.path, yield* next.get, 3 * (yield* Node.delta))
        yield* position.set(step.position)
        yield* next.set(step.next)
      }))
      return { position: position.get }
    })
  }) {}
  const Game = Node.simulation(Guard)
  const live = yield* Story.simulate(Game), replay = yield* Story.simulate(Game)
  for (let i = 0; i < 41; i++) live.tick()
  const at = live.read(guard => guard.position)
  assert.ok(!Number.isInteger(at.x) || !Number.isInteger(at.y))
  replay.restore(live.checkpoint())
  for (let i = 0; i < 300; i++) {
    live.tick()
    replay.tick()
    assert.equal(live.checkpoint(), replay.checkpoint())
  }
  assert.deepEqual(live.read(guard => guard.position), p(7, 0))
}))
