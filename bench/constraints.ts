import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { bellWalk } from "../examples/constraints/constraints.ts"

await Effect.runPromise(Effect.gen(function*() {
  const scene = yield* bellWalk
  let s = scene.initial({})
  for (let i = 0; i < 120; i++) s = scene.step(s, { input: { walk: 1 } }).state
  const checkpoint = scene.checkpoint(s)
  const times: number[] = []
  const batch = (i: number) => ({ input: { walk: i % 300 < 150 ? -1 : 1 } })
  for (let i = 0; i < 600; i++) {
    const start = performance.now()
    s = scene.step(s, batch(i)).state
    times.push(performance.now() - start)
  }
  let replay = yield* scene.restore(checkpoint)
  for (let i = 0; i < times.length; i++) replay = scene.step(replay, batch(i)).state
  assert.equal(scene.checkpoint(replay), scene.checkpoint(s))
  assert.ok(s.model >= 3)
  times.sort((a, b) => a - b)
  const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
  console.table({ ticks: times.length, rings: s.model, p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) })
}).pipe(Effect.provide(Rapier2D.layer({ events: true, substeps: 2 }))))
