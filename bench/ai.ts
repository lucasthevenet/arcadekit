import { strict as assert } from "node:assert"
import { Context, Effect } from "effect"
import { Node } from "arcadekit"
import { Statechart } from "arcadekit/ai"
import { load, save } from "../packages/arcadekit/dist/internal/kernel/checkpoint.js"
import { program } from "../packages/arcadekit/dist/internal/kernel/program.js"
import { Honeybee, Meadow } from "../test/fixtures/ai/ai.ts"

// Every bee has a behavior tree of its own, and flies by it.
const Shift = Statechart.make({
  name: "Shift", initial: "Foraging",
  states: {
    Foraging: { after: { ticks: 260, target: "Rest" } },
    Rest: { after: { ticks: 40, target: "Foraging" } }
  }
})
const Colony = Node.implement(Meadow, {
  make: Effect.fnUntraced(function*({ agents }: { readonly agents: number }) {
    const shift = yield* Node.state(Shift.initial()), bees = yield* Node.group("Bees", Honeybee)
    for (let i = 0; i < agents; i++) yield* bees.spawn()
    yield* Node.process(Effect.gen(function*() {
      yield* shift.update(now => Shift.step(now).state)
      for (const bee of yield* bees.all) yield* bee.live
    }))
    return { wet: Effect.map(shift.get, now => now.value === "Rest"), flower: Effect.succeed(1 as const) }
  })
})

const quiet = { roster: [], frames: {} }, agents = 1000
const game = program(Node.simulation(Colony), { services: Context.empty(), props: { agents } })
let state = game.start([])
for (let i = 0; i < 40; i++) state = game.tick(state, quiet)
const saved = save(game, state), times: number[] = []
for (let i = 0; i < 300; i++) {
  const before = performance.now()
  state = game.tick(state, quiet)
  times.push(performance.now() - before)
}
let replay = load(game, saved)
for (let i = 0; i < times.length; i++) replay = game.tick(replay, quiet)
assert.equal(save(game, state), save(game, replay))
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  agents, ticks: times.length, p50ms: percentile(0.5), p95ms: percentile(0.95),
  p99ms: percentile(0.99), checkpointBytes: Buffer.byteLength(saved)
})
