import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { count, dominoes, Push, Restart, settings } from "../examples/dominoes/dominoes.ts"

// Time only live simulation. Include ECS, contact processing and binary snapshots.
// Repeat the measured ticks from an earlier turn in the track to check replay.
const run = Effect.gen(function*() {
  const { scene } = yield* dominoes
  let state = scene.initial({})
  // Keep measuring moving tiles after each tabletop run finishes.
  function advance(s: typeof state) {
    if (s.model.fallen === count) return scene.step(s, { messages: [new Restart()] }).state
    if (!s.model.running) return scene.step(s, { messages: [scene.local(new Push())] }).state
    return scene.step(s).state
  }
  while (state.tick < 60) state = advance(state)
  const start = scene.checkpoint(state)
  const times: number[] = []
  let runs = 0
  for (let i = 0; i < 600; i++) {
    const before = performance.now()
    state = advance(state)
    times.push(performance.now() - before)
    if (state.model.fallen === count) runs++
  }
  const finish = scene.checkpoint(state)
  let replay = yield* scene.restore(start)
  while (replay.tick < state.tick) replay = advance(replay)
  assert.ok(scene.checkpoint(replay) === finish, "3D solver replay diverged")
  assert.ok(runs > 0)
  times.sort((a, b) => a - b)
  const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
  console.table({
    tiles: count, completedRuns: runs, replayTicks: times.length,
    p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
    checkpointBytes: Buffer.byteLength(finish)
  })
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier3D.layer(settings))))
