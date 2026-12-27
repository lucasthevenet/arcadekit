// Separate construction from repeated lookups on the same immutable snapshot. Then play a game whose nodes ask who is near.
import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import { Effect, Option } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"

let seed = 57
function coordinate() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 0x1_0000_0000 * 4096
}
const box = (size: number) => Bounds2.fromCenter(Vec2.make(coordinate(), coordinate()), Vec2.make(size, size))
const boxes = Array.from({ length: 10_000 }, () => box(8))
const queries = Array.from({ length: 500 }, () => box(64))
const scan = (area: Bounds2.Bounds2) => boxes.filter(it => Bounds2.intersects(it, area))
const expected = queries.map(scan)

function measure(name: string, build: () => Pick<Spatial2D.Index<Bounds2.Bounds2>, "overlap">) {
  const builds: number[] = [], batches: number[] = []
  for (let i = -3; i < 9; i++) {
    const start = performance.now()
    const index = build()
    const ready = performance.now()
    const hits = queries.map(area => index.overlap(area))
    const stop = performance.now()
    assert.deepEqual(hits, expected)
    if (i >= 0) {
      builds.push(ready - start)
      batches.push(stop - ready)
    }
  }
  const median = (times: number[]) => +times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!.toFixed(3)
  return { name, items: boxes.length, queries: queries.length, buildMs: median(builds), batchMs: median(batches) }
}

console.table([
  measure("Scan", () => ({ overlap: scan })),
  measure("Grid", () => Spatial2D.grid(boxes, it => it, { cellSize: 64 })),
  measure("BVH", () => Spatial2D.bvh(boxes, it => it))
])

/** A game whose enemies walk and are members. The turrets ask for the nearest one on every tick, and so do `hunters` of the enemies. */
class Enemy extends Node.Service<Enemy>()("Enemy", {
  make: Effect.fnUntraced(function*({ x, y, hunts }: { readonly x: number; readonly y: number; readonly hunts: boolean }) {
    const place = yield* Node2D.place({ x, y }), target = yield* Node.state<Node.Ref | null>(null)
    yield* Spatial2D.member({ radius: 8 })
    yield* Node.process(place.update(now => ({ ...now, x: now.x + 0.1 })))
    if (hunts) yield* Node.process(Effect.flatMap(look, target.set))
  })
}) {}
const look: Effect.Effect<Node.Ref | null, never, Node.Current> =
  Effect.map(Spatial2D.nearest(Enemy, { within: 150 }), found => Option.getOrNull(found)?.node ?? null)
class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fnUntraced(function*({ x, y }: { readonly x: number; readonly y: number }) {
    yield* Node2D.place({ x, y })
    const target = yield* Node.state<Node.Ref | null>(null)
    yield* Node.process(Effect.flatMap(look, target.set))
    return { target: target.get }
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*({ enemies, turrets, hunters }: { readonly enemies: number; readonly turrets: number; readonly hunters: number }) {
    // The same crowding, however many there are.
    const side = Math.sqrt(enemies) * 60, spot = () => ({ x: coordinate() / 4096 * side, y: coordinate() / 4096 * side })
    for (let i = 0; i < enemies; i++) yield* Enemy.add(`Enemy ${i}`, { ...spot(), hunts: i < hunters })
    const all = []
    for (let i = 0; i < turrets; i++) all.push(yield* Turret.add(`Turret ${i}`, spot()))
    return { targets: Effect.all(all.map(it => it.target)) }
  })
}) {}
const Game = Node.simulation(Field)

const play = (enemies: number, turrets: number, hunters: number) => Effect.scoped(Effect.gen(function*() {
  const session = yield* Session.run(Game, { props: { enemies, turrets, hunters } })
  for (let i = 0; i < 60; i++) yield* session.tick()
  const times: number[] = []
  for (let i = 0; i < 120; i++) {
    const start = performance.now()
    yield* session.tick()
    times.push(performance.now() - start)
  }
  const targets = session.read(root => root.targets)
  if (turrets > 0) assert(targets.some(target => target !== null))
  return +times.sort((a, b) => a - b)[60]!.toFixed(3)
}))

const rows = []
for (const enemies of [100, 300, 1_000]) rows.push({
  enemies,
  nobodyMs: await Effect.runPromise(play(enemies, 0, 0)),
  turretsMs: await Effect.runPromise(play(enemies, 20, 0)),
  everyEnemyMs: await Effect.runPromise(play(enemies, 0, enemies))
})
console.log("Milliseconds of a whole tick, by who asks for the nearest enemy: nobody, 20 turrets or every enemy")
console.table(rows)
