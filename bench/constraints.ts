import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { BellWalkGame, Hike } from "../packages/rapier/test/fixtures/constraints/constraints.ts"

const hiker = Player.Id.make("hiker")
await Effect.runPromise(Effect.gen(function*() {
  const open = Story.simulate(BellWalkGame, { roster: [hiker] })
  const live = yield* open
  live.hold(hiker, Hike.Walk, 1)
  live.tick(120)
  const checkpoint = live.checkpoint()
  const times: number[] = []
  const walk = (i: number) => i % 300 < 150 ? -1 : 1
  for (let i = 0; i < 600; i++) {
    live.hold(hiker, Hike.Walk, walk(i))
    const start = performance.now()
    live.tick()
    times.push(performance.now() - start)
  }
  const replay = yield* open
  replay.restore(checkpoint)
  for (let i = 0; i < times.length; i++) {
    replay.hold(hiker, Hike.Walk, walk(i))
    replay.tick()
  }
  assert.equal(replay.checkpoint(), live.checkpoint())
  const rings = live.read(walk => walk.rings)
  assert.ok(rings >= 3)
  times.sort((a, b) => a - b)
  const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
  console.table({ ticks: times.length, rings, p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) })
}).pipe(Effect.provide(Rapier2D.layer)))
