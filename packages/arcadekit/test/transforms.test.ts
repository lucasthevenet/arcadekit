import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Node } from "arcadekit"
import { Component, Entity, Phase, Prefab, Query, System, Transform2D, Transform3D, World } from "arcadekit/ecs"
import { Bounds2, Mat3, Mat4, Quat, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"

function close(a: readonly number[], b: readonly number[]) {
  assert.ok(a.every((n, i) => Math.abs(n - b[i]!) < 1e-10), `${a} != ${b}`)
}

const { Parent, Local, local } = Transform2D
const Leaf = Component.tag("Leaf")
const Part = Prefab.make("Part", { local: Local, leaf: Leaf })
const Joint = Prefab.make("Joint", { local: Local })
const tree = World.define({ components: [Local, Leaf], relations: [Parent] })
function skeleton() {
  const view = tree.initial(w => {
    const end = w.spawn(Part, { local: local({ x: 3, angle: -0.6 }) })
    const mid = w.spawn(Joint, { local: local({ y: 2, angle: 0.7 }) })
    const root = w.spawn(Joint, { local: local({ x: 1, y: 2, angle: 0.5, scale: Vec2.make(2, -3) }) })
    w.relate(end, Parent, mid)
    w.relate(mid, Parent, root)
  })
  const ids = view.rows(Transform2D.query).map(r => r.entity)
  return { view, end: ids[0]!, mid: ids[1]!, root: ids[2]! }
}

it("child-first views resolve ancestors once and provide independent spatial snapshots", () => {
  const { view, end, mid, root } = skeleton()
  const hierarchy = Transform2D.hierarchy(view)
  const matrices = view.rows(Transform2D.query).map(r => Transform2D.matrix(r.local))
  const expected = Mat3.multiply(Mat3.multiply(matrices[2]!, matrices[1]!), matrices[0]!)
  assert.deepEqual(hierarchy.world(end), expected)
  assert.deepEqual(Transform2D.world(view, end), expected)
  assert.deepEqual(hierarchy.entries.map(n => n.entity), [end, mid, root])
  const box = Bounds2.fromCenter(Vec2.zero, Vec2.one)
  const index = Spatial2D.grid(hierarchy.bounds(id => view.has(id, Leaf) ? box : undefined), it => it.bounds, { cellSize: 4 })
  const point = Mat3.position(expected)
  assert.deepEqual(index.overlap(Bounds2.point(point)).map(it => it.entity), [end])
  const removed = tree.commands(view, w => w.despawn(end))
  const next = tree.commands(removed, w => { w.spawn(Joint, { local: local() }) })
  const replacement = next.rows(Transform2D.query)[0]!.entity
  assert.equal(replacement.index, end.index)
  assert.throws(() => hierarchy.world(replacement), /Missing/)
  assert.throws(() => Transform2D.world(next, end), /Missing/)
  const hit = Option.getOrThrow(index.nearest(point))
  assert.ok(Option.isNone(next.resolve(Entity.ref(hit.item.entity))))
  assert.equal(hit.item.entity, end)
})

it("keepWorld reparenting preserves shear and queues the matrix with the link", () => {
  const { view, end, root, mid } = skeleton()
  const original = Transform2D.world(view, end)
  const moved = tree.commands(view, w => {
    Transform2D.reparent(w, end, root, { keepWorld: true })
    assert.deepEqual(w.targets(end, Parent), [mid])
    assert.deepEqual(Transform2D.world(w, end), original)
  })
  assert.deepEqual(moved.targets(end, Parent), [root])
  close(Transform2D.world(moved, end), original)
  const detached = tree.commands(moved, w => Transform2D.reparent(w, end, undefined, { keepWorld: true }))
  assert.deepEqual(detached.targets(end, Parent), [])
  close(Transform2D.world(detached, end), original)
  const linked = tree.commands(detached, w => Transform2D.reparent(w, end, mid))
  close(Transform2D.world(linked, end), Mat3.multiply(Transform2D.world(view, mid), original))
  assert.deepEqual(Transform2D.world(view, end), original)
})

it("deferred writes copy their inputs and validate presence when structural edits commit", () => {
  const { view, end } = skeleton()
  const row = { ...local({ x: 12 }) }
  const next = tree.commands(view, w => {
    w.set(end, Local, row, { defer: true })
    row.x = 99
    assert.equal(Option.getOrThrow(w.get(end, Local)).x, 3)
  })
  assert.equal(Option.getOrThrow(next.get(end, Local)).x, 12)
  assert.throws(() => tree.commands(view, w => {
    w.detach(end, Local)
    w.set(end, Local, row, { defer: true })
  }), /lacks/)
  assert.equal(Option.getOrThrow(view.get(end, Local)).x, 3)
})

it("invalid graph edits, singular parents and missing transforms never corrupt a previous snapshot", () => {
  const { view, end, root, mid } = skeleton()
  const before = Transform2D.world(view, end)
  assert.throws(() => tree.commands(view, w => Transform2D.reparent(w, root, end, { keepWorld: true })), /Cycle/)
  const collapsed = tree.commands(view, w => w.set(root, Local, local({ scale: 0 })))
  assert.throws(() => tree.commands(collapsed, w => Transform2D.reparent(w, end, root, { keepWorld: true })), /singular/)
  const incomplete = tree.commands(view, w => w.detach(mid, Local))
  assert.throws(() => Transform2D.hierarchy(incomplete), /Missing/)
  assert.deepEqual(Transform2D.world(view, end), before)
  const orphan = tree.commands(view, w => w.despawn(mid))
  assert.deepEqual(orphan.targets(end, Parent), [])
  assert.deepEqual(Transform2D.world(orphan, end), Transform2D.matrix(Option.getOrThrow(view.get(end, Local))))
})

it("deep child-first chains do not depend on the JS call stack", () => {
  const count = 12_000
  const result = tree.initial(w => {
    let child = w.spawn(Joint, { local: local({ x: 1 }) })
    for (let i = 1; i < count; i++) {
      const parent = w.spawn(Joint, { local: local({ x: 1 }) })
      w.relate(child, Parent, parent)
      child = parent
    }
  })
  const first = Transform2D.hierarchy(result).entries[0]!
  assert.equal(Mat3.position(first.matrix).x, count)
  assert.deepEqual(Transform2D.world(result, first.entity), first.matrix)
})

it.effect("a system reads typed borrowed rows after motion and restores a graph with fresh handles", () => Effect.gen(function*() {
  const move = System.define("Move", {
    phase: Phase.motion, query: Query.make({ write: { local: Local }, without: [Leaf] })
  }).make($ => {
    $.rows.forEach(({ local }) => { local.x += 2 })
  })
  const seen: number[] = []
  const scan = System.define("Scan", {
    phase: Phase.contacts, query: Transform2D.query, relations: [Parent]
  }).make($ => {
    const entries = Transform2D.hierarchy($).bounds(Bounds2.point(Vec2.zero))
    const hit = Option.getOrThrow(Spatial2D.bvh(entries, it => it.bounds).nearest(Vec2.make(100, 0)))
    seen.push(hit.point.x)
  })
  const world = World.define({ components: [Local, Leaf], systems: [scan, move], relations: [Parent] })
  class Rig extends Node.Service<Rig>()("Rig", {
    make: () => Effect.map(World.add("World", world, world => {
      const root = world.spawn(Joint, { local: local() })
      const end = world.spawn(Part, { local: local({ x: 3 }) })
      world.relate(end, Parent, root)
    }), held => held.view)
  }) {}
  const Game = Node.simulation(Rig)
  const next = yield* Story.simulate(Game)
  next.tick()
  const copy = yield* Story.simulate(Game)
  copy.restore(next.checkpoint())
  const old = next.read(view => view).rows(Transform2D.query)[1]!.entity
  const fresh = Option.getOrThrow(copy.read(view => view).resolve(Entity.ref(old)))
  assert.notEqual(fresh, old)
  assert.throws(() => Transform2D.world(copy.read(view => view), old), /Missing/)
  assert.deepEqual(Transform2D.world(copy.read(view => view), fresh), Transform2D.world(next.read(view => view), old))
  copy.tick()
  next.tick()
  assert.equal(copy.checkpoint(), next.checkpoint())
  assert.deepEqual(seen, [5, 7, 7])
}))

it("3D reparenting retains rotations, reflections and nonuniform scales", () => {
  const { Local, Parent, local, world, reparent, hierarchy, query } = Transform3D
  const plan = World.define({ components: [Local], relations: [Parent] })
  const prefab = Prefab.make("3D", { local: Local })
  const initial = plan.initial(w => {
    const a = w.spawn(prefab, { local: local({ rotation: Quat.fromEuler({ yaw: 1, pitch: 1, roll: 1 }), scale: Vec3.make(1, 3, 4) }) })
    const b = w.spawn(prefab, { local: local({ x: 9, z: 2, scale: Vec3.make(-2, 3, 1) }) })
    const c = w.spawn(prefab, { local: local({ z: 4, rotation: Quat.fromEuler({ roll: 1 }) }) })
    w.relate(c, Parent, a)
    w.relate(b, Parent, a)
  })
  const rows = initial.rows(query)
  const b = rows[1]!.entity, c = rows[2]!.entity
  const expected = hierarchy(initial).world(c)
  const next = plan.commands(initial, w => reparent(w, c, b, { keepWorld: true }))
  close(world(next, c), expected)
  close(Vec3.toTuple(Mat4.position(world(next, c))), Vec3.toTuple(Mat4.position(hierarchy(next).world(c))))
})

it.effect("goes on from a match that was saved when transforms were in `arcadekit/spatial`", () => Effect.gen(function*() {
  const Flat = Prefab.make("Flat", { local: Transform2D.Local }), Solid = Prefab.make("Solid", { local: Transform3D.Local })
  const move = System.define("Move", { phase: Phase.motion, query: Query.make({ write: { local: Transform2D.Local } }) })
    .make($ => { $.rows.forEach(({ local }) => { local.x += 0.5 }) })
  const turn = System.define("Turn", { phase: Phase.motion, query: Query.make({ write: { local: Transform3D.Local } }) })
    .make($ => { $.rows.forEach(({ local }) => { local.y -= 0.25 }) })
  const plan = World.define({
    components: [Transform2D.Local, Transform3D.Local], relations: [Transform2D.Parent, Transform3D.Parent], systems: [move, turn]
  })
  // The bits that it was saved with.
  const tilted = { x: 0.5709414713577319, y: 0.1675187912463969, z: 0.5709414713577319, w: 0.5656758145325665 }
  class Rig extends Node.Service<Rig>()("Rig", {
    make: () => Effect.map(World.add("World", plan, world => {
      const ship = world.spawn(Flat, { local: Transform2D.local({ x: 1, angle: 0.5, scale: Vec2.make(2, -3) }) })
      const light = world.spawn(Flat, { local: Transform2D.local({ x: 3 }) })
      world.relate(light, Transform2D.Parent, ship)
      const arm = world.spawn(Solid, { local: Transform3D.local({ z: 2, rotation: tilted }) })
      const hand = world.spawn(Solid, { local: Transform3D.local({ x: 4 }) })
      world.relate(hand, Transform3D.Parent, arm)
    }), held => held.view)
  }) {}
  const saved = readFileSync(new URL("./fixtures/recordings/transforms.json", import.meta.url), "utf8").trim()
  const Game = Node.simulation(Rig), played = yield* Story.simulate(Game), story = yield* Story.simulate(Game)
  played.tick(5)
  // The same match played now is saved in the same form, letter by letter.
  assert.equal(played.checkpoint(), saved)
  story.restore(saved)
  assert.equal(story.checkpoint(), saved)
  const view = story.read(view => view)
  const [, light] = Transform2D.hierarchy(view).entries, [, hand] = Transform3D.hierarchy(view).entries
  assert.deepEqual(Mat3.position(light!.matrix), Vec2.make(13.1534081807941, 5.273680924646233))
  assert.deepEqual(Mat4.position(hand!.matrix), Vec3.make(1.736017218671766, 2.4787604747006076, 2.8031746626890377))
  story.tick(5)
  played.tick(5)
  assert.equal(story.checkpoint(), played.checkpoint())
}))
