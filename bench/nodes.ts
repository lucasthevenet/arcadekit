/**
 * What a game made of nodes costs: a tick, a rollback, a checkpoint and what a view reads, for more and more nodes. Every
 * unit is a scene of three nodes with state, a timer, a child that is carried, and signals between them.
 */
import { performance } from "node:perf_hooks"
import { Context, Effect } from "effect"
import { Node, Node2D } from "arcadekit"
import { load, save } from "../packages/arcadekit/dist/internal/kernel/checkpoint.js"
import { recordOf } from "../packages/arcadekit/dist/internal/kernel/contract.js"
import { program } from "../packages/arcadekit/dist/internal/kernel/program.js"

class Health extends Node.Service<Health>()("Health", {
  make: Effect.fnUntraced(function*() {
    const points = yield* Node.state(100), hurt = yield* Node.signal<number>()
    return { points: points.get, hurt, damage: (by: number) => Effect.andThen(points.update(n => n - by), hurt.emit(by)) }
  })
}) {}
class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fnUntraced(function*() {
    const aim = yield* Node2D.place({ x: 1, y: 0 })
    yield* Node.process(aim.update(pose => ({ ...pose, angle: pose.angle + 0.01 })))
    return { muzzle: Node2D.pose }
  })
}) {}
class Unit extends Node.Service<Unit>()("Unit", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const place = yield* Node2D.place({ x, y: 0 })
    const health = yield* Health.add("Health")
    yield* Turret.add("Turret")
    const hits = yield* Node.state(0)
    yield* Node.connect(health.hurt, () => hits.update(n => n + 1))
    yield* Node.every("500 millis", health.damage(1))
    yield* Node.process(place.update(pose => ({ ...pose, y: pose.y + 0.1 })))
    return { hits: hits.get }
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*({ units }: { readonly units: number }) {
    const all = yield* Node.group("Units", Unit)
    for (let i = 0; i < units; i++) yield* all.spawn({ x: i })
    return { units: all.all }
  })
}) {}
const Game = Node.simulation(Field)

const quiet = { roster: [], frames: {} }
const median = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1]!
function measure(runs: number, run: (i: number) => void) {
  for (let i = 0; i < runs; i++) run(i)
  return median(Array.from({ length: runs }, (_, i) => {
    const start = performance.now()
    run(i)
    return performance.now() - start
  }))
}

console.log("nodes  tick ms  8-tick rollback ms  save ms  load ms")
for (const units of [30, 100, 300, 1000]) {
  const game = program(recordOf(Game)!, { services: Context.empty(), props: { units } as never })
  let state = game.start([])
  const commits = [state]
  const tick = measure(120, () => { commits.push(state = game.tick(state, quiet)) })
  const rollback = measure(20, () => {
    let from = commits.at(-9)!
    for (let i = 0; i < 8; i++) from = game.tick(from, quiet)
  })
  const text = save(game, state)
  const saving = measure(10, () => { save(game, state) }), loading = measure(5, () => { load(game, text) })
  console.log([units * 3 + 2, tick.toFixed(3), rollback.toFixed(2), saving.toFixed(2), loading.toFixed(1)].join("\t"))
}
