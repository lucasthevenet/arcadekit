import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { bellWalk, Hike } from "../examples/constraints/constraints.ts"

const hiker = Player.Id.make("hiker")
await Effect.runPromise(Effect.gen(function*() {
  const { BellWalk, BellWalkLogic } = yield* bellWalk
  const open = () => Story.simulate(BellWalkLogic, { roster: [hiker] })
  const live = open()
  live.hold(hiker, Hike.walk, 1)
  live.tick(120)
  const checkpoint = live.checkpoint()
  const times: number[] = []
  const walk = (i: number) => i % 300 < 150 ? -1 : 1
  for (let i = 0; i < 600; i++) {
    live.hold(hiker, Hike.walk, walk(i))
    const start = performance.now()
    live.tick()
    times.push(performance.now() - start)
  }
  const replay = open()
  replay.restore(checkpoint)
  for (let i = 0; i < times.length; i++) {
    replay.hold(hiker, Hike.walk, walk(i))
    replay.tick()
  }
  assert.equal(replay.checkpoint(), live.checkpoint())
  const { rings } = live.model(BellWalk)!
  assert.ok(rings >= 3)
  times.sort((a, b) => a - b)
  const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
  console.table({ ticks: times.length, rings, p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) })
}).pipe(Effect.provide(Rapier2D.layer({ substeps: 2 }))))
