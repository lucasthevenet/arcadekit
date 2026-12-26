/**
 * What a confirmed tick of a game with an ECS world costs.
 *
 * A local session runs each tick once. An online session predicts a tick and later confirms it, and the confirmation
 * used to re-run the tick and then encode every world twice to compare the two commits. This measures both paths with
 * 1,000 entities, which is where encoding the world dominates everything else.
 *
 * Run with `node --expose-gc bench/world.ts`.
 */
import { Effect, Random } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { present } from "../packages/arcadekit/dist/internal/kernel/players.js"

const Position = Component.struct("Position", { x: Field.f32(), y: Field.f32() })
const Velocity = Component.struct("Velocity", { x: Field.f32(), y: Field.f32() })
const Mote = Prefab.make("Mote", { position: Position, velocity: Velocity })
const moving = Query.make({ read: { velocity: Velocity }, write: { position: Position } })

const Drift = System.define("Drift", { phase: Phase.motion, query: moving })
  .make(({ rows, dt }) =>
    rows.forEach(row => {
      row.position.x += row.velocity.x * dt
      row.position.y += row.velocity.y * dt
    })
  )

const world = World.define({ components: [Position, Velocity], systems: [Drift] })

const Swarm = Node.simulation(Node.Service<{ readonly Swarm: true }>()("Swarm", {
  make: Effect.fnUntraced(function*({ size }: { readonly size: number }) {
    const held = yield* World.add("World", world)
    const next = Effect.replicateEffect(Random.next, 4)
    const motes = yield* Effect.replicateEffect(next, size)
    yield* held.change(world => {
      for (const [x, y, vx, vy] of motes) {
        world.spawn(Mote, { position: { x: x! * 100, y: y! * 100 }, velocity: { x: vx! - 0.5, y: vy! - 0.5 } })
      }
    })
  })
}))

const samples = 120
const warmup = 20
const round = (n: number) => Math.round(n * 1000) / 1000

function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number) => round(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!)
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length
  return { mean: round(mean), p50: at(0.5), p95: at(0.95), p99: at(0.99) }
}

function heap() {
  global.gc?.()
  return process.memoryUsage().heapUsed
}

/** One local session: enrol, submit and settle, which is one run of the tick and no comparison. */
function offline(size: number) {
  const { line } = Effect.runSync(Session.run(Session.local(Swarm, { props: { size }, seats: 1 })))
  const times: number[] = []
  for (let tick = 1; tick <= samples + warmup; tick++) {
    const start = performance.now()
    line.enroll(tick, present(["0"]))
    line.submit(tick, "0", Input.neutral)
    line.settle(tick)
    const end = performance.now()
    if (tick > warmup) times.push(end - start)
  }
  return percentiles(times)
}

/**
 * One online client with a lead: it predicts `lead` ticks ahead, learns the other player's frame that many ticks
 * late, and confirms a tick once that frame arrives. The other player holds an input and changes it every
 * `changeEvery` ticks, which is the shape of real play: long stretches the prediction gets right, and the odd press
 * it does not.
 */
function client(size: number, lead: number, changeEvery: number) {
  const { line } = Effect.runSync(Session.run(Session.local(Swarm, { props: { size }, seats: 2 })))
  const seats = ["0", "1"]
  const pushing: Input.Frame = { actions: { "Bench.Push": 1 }, groups: [] }
  const frameAt = (tick: number) => Math.floor(tick / changeEvery) % 2 === 0 ? Input.neutral : pushing
  const predicted: number[] = []
  const confirmed: number[] = []
  for (let tick = 1; tick <= samples + warmup + lead; tick++) {
    if (tick <= samples + warmup) {
      line.enroll(tick, present(seats))
      // Its own frame is known at once; the other player's is still in flight.
      line.submit(tick, "0", frameAt(tick))
      const start = performance.now()
      line.advance()
      const end = performance.now()
      if (tick > warmup) predicted.push(end - start)
    }
    const late = tick - lead
    if (late >= 1) {
      line.submit(late, "1", frameAt(late))
      const start = performance.now()
      line.settle(late)
      const end = performance.now()
      if (late > warmup) confirmed.push(end - start)
    }
  }
  const { rollbacks, mispredicted } = line.progress()
  return { predicted: percentiles(predicted), confirmed: percentiles(confirmed), rollbacks, mispredicted }
}

const size = Number(process.argv[2] ?? 1000)
const before = heap()
const results = {
  entities: size,
  local: offline(size),
  lead1: client(size, 1, 30),
  lead6: client(size, 6, 30),
  lead6Jittery: client(size, 6, 2),
  heapMb: round((heap() - before) / 1024 / 1024)
}
console.log(JSON.stringify(results, null, 2))
