import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Rapier3D } from "arcadekit/physics3d"
import { count, dominoes, Push, settings } from "../examples/dominoes.ts"

// Time only live simulation. Include ECS, contact processing and binary snapshots.
// Repeat the measured ticks from an earlier turn in the track to check replay.
const run = Effect.gen(function*() {
  const { scene } = yield* dominoes
  let state = scene.step(scene.initial({}), { actions: [new Push()] }).state
  while (state.tick < 120) state = scene.step(state).state
  const start = scene.checkpoint(state)
  const times: number[] = []
  for (let i = 0; i < 600; i++) {
    const before = performance.now()
    state = scene.step(state).state
    times.push(performance.now() - before)
  }
  const finish = scene.checkpoint(state)
  let replay = yield* scene.restore(start)
  while (replay.tick < state.tick) replay = scene.step(replay).state
  assert.ok(scene.checkpoint(replay) === finish, "3D solver replay diverged")
  assert.ok(state.model.fallen > count / 2)
  times.sort((a, b) => a - b)
  const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
  console.table({
    tiles: count, impacts: state.model.impacts, replayTicks: times.length,
    p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
    checkpointBytes: Buffer.byteLength(finish)
  })
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier3D.layer(settings))))
