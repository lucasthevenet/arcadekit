/** Time a game tick by tick, then replay the same ticks from a checkpoint and expect the same end. */
import { strict as assert } from "node:assert"
import { Effect } from "effect"
import type { Game } from "../packages/arcadekit/src/internal/kernel/game.js"
import { Story } from "arcadekit/testing"

export const measure = (
  game: Game<any, never>, options: { readonly warm: number; readonly ticks: number }, about: Record<string, number>
) => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const live = yield* Story.simulate(game), again = yield* Story.simulate(game)
  live.tick(options.warm)
  const start = live.checkpoint(), times: number[] = []
  for (let tick = 0; tick < options.ticks; tick++) {
    const before = performance.now()
    live.tick()
    times.push(performance.now() - before)
  }
  again.restore(start)
  again.tick(options.ticks)
  assert.equal(again.checkpoint(), live.checkpoint())
  times.sort((a, b) => a - b)
  const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
  console.table({
    ...about, ticks: options.ticks, p50ms: percentile(.5), p95ms: percentile(.95), p99ms: percentile(.99),
    checkpointBytes: Buffer.byteLength(start)
  })
})))
