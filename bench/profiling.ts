import assert from "node:assert/strict"
import { Effect } from "effect"
import { Simulation, Session, type Scene } from "arcadekit"
import { Profiler } from "arcadekit/inspector"
import { Couriers, Dispatch } from "../examples/couriers.ts"
import { Drop, pegDrop } from "../examples/profiling.ts"

function compare<D extends Scene.Spec>(
  definition: Simulation.Simulation<D>, props: Scene.Props<D>, action: Scene.Intent<D>, every: number, ticks: number
) {
  const run = (enabled: boolean) => Effect.scoped(Effect.gen(function*() {
    const game = yield* Session.open(definition, props, { seed: 123 })
    const profile = enabled ? yield* Profiler.attach(game, { maxTicks: 120 }) : undefined
    const start = performance.now()
    for (let i = 0; i < ticks; i++) {
      if (i % every === 0) yield* game.send(action)
      yield* game.step()
    }
    const us = (performance.now() - start) * 1000 / ticks
    if (profile) {
      const report = yield* profile.snapshot
      assert.equal(report.ticks.length, 120)
      assert.equal(report.ticks.at(-1)!.tick, ticks)
      assert.equal(report.summary.sampleErrors, 0)
    }
    return { us, checkpoint: yield* game.checkpoint }
  }))
  return Effect.gen(function*() {
    const plain: number[] = [], recorded: number[] = []
    // Warm both paths, then alternate order to reduce JIT and GC bias.
    for (let round = 0; round <= 8; round++) {
      const first = yield* run(round % 2 === 0)
      const second = yield* run(round % 2 !== 0)
      assert.equal(first.checkpoint, second.checkpoint)
      if (!round) continue
      plain.push(round % 2 ? first.us : second.us)
      recorded.push(round % 2 ? second.us : first.us)
    }
    const median = (values: number[]) => {
      values.sort((a, b) => a - b)
      return (values[3]! + values[4]!) / 2
    }
    const a = median(plain), b = median(recorded)
    console.log(`${definition.scene.spec.name} · 8 × ${ticks} ticks · median µs/tick   plain ${a.toFixed(2)}   profiled ${b.toFixed(2)}   delta ${(b - a).toFixed(2)}`)
  })
}

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  yield* compare(Simulation.fromScene(Couriers), {}, new Dispatch({ parcel: "test", speed: 1 }), 6, 2000)
  yield* compare(Simulation.fromScene(yield* pegDrop), {}, new Drop({ x: 2, burst: true }), 90, 240)
})))
