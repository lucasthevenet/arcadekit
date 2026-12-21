import assert from "node:assert/strict"
import { Effect, Layer } from "effect"
import { Player as Id, Tick } from "arcadekit"
import { Arena, Sprint } from "../../examples/players/arena.ts"
import { Course, RelayLayer } from "./games/relay.ts"
import * as Simulation from "./src/Simulation.ts"

// The same relay, inputs and sprints on both engines, without networking. Run `node prototypes/cluster/bench.ts`.
const warmup = 500, ticks = 3000
const percentile = (samples: number[], p: number) => samples.sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1]!.toFixed(3)
const report = (name: string, size: number, samples: number[]) =>
  console.log(`${name.padEnd(9)} ${String(size).padStart(2)} players  p50 ${percentile(samples, 0.5)} ms  p95 ${percentile(samples, 0.95)} ms`)

const run = (size: number) => Effect.gen(function*() {
  const ids = Array.from({ length: size }, (_, slot) => Id.Id.make(String(slot)))
  const roster = ids.map((member, slot): Id.Status => ({ slot, member, present: true }))
  const move = (tick: number, slot: number) => Math.cos((tick + slot) / 10)
  const sprints = (tick: number, slot: number) => (tick + slot) % 30 === 0
  const address = { type: "Relay", id: "bench" }

  let original = Arena.initial({ length: 32 }, { players: roster })
  const sim = yield* Simulation.Simulation
  yield* sim.predict({ roster, messages: [{ address, tag: "GetStandings", payload: undefined, sender: null }] })

  const before: number[] = [], after: number[] = []
  for (let tick = 0; tick < warmup + ticks; tick++) {
    const players = ids.map((_, slot) => ({ input: { move: move(tick, slot) }, commands: sprints(tick, slot) ? [new Sprint()] : [] }))
    const frame: Simulation.Frame = {
      controls: Object.fromEntries(ids.map((id, slot) => [id, { move: move(tick, slot) }])),
      messages: ids.flatMap((sender, slot) => sprints(tick, slot) ? [{ address, tag: "Sprint", payload: undefined, sender }] : [])
    }
    let started = performance.now()
    original = Arena.step(original, { players }).state
    if (tick >= warmup) before.push(performance.now() - started)
    started = performance.now()
    Effect.runSync(sim.predict(frame))
    if (tick >= warmup) after.push(performance.now() - started)
  }
  assert.deepEqual((yield* sim.snapshot).instances[0]!.values[0], original.model)
  report("today", size, before)
  report("prototype", size, after)
}).pipe(Effect.provide(RelayLayer.pipe(
  Layer.provide(Layer.succeed(Course, { length: 32 })),
  Layer.provideMerge(Simulation.layer), Layer.provide(Simulation.layerConfig({ clock: Tick.fixed(30) }))
)))

for (const size of [2, 64]) await Effect.runPromise(run(size))
