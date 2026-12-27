import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { count, DominoRunGame, Tabletop } from "../packages/rapier/test/fixtures/dominoes/dominoes.ts"

const player = Player.Id.make("player")
// Time only live simulation. Include ECS, contact processing and binary snapshots.
// Repeat the measured ticks from an earlier turn in the track to check replay.
const run = Effect.gen(function*() {
  const open = Story.simulate(DominoRunGame, { roster: [player] })
  // Keep measuring moving tiles after each tabletop run finishes.
  function advance(table: Effect.Success<typeof open>) {
    const { fallen, running } = table.read(({ run }) => run)
    if (fallen === count) table.press(player, Tabletop.Reset)
    else if (!running) table.press(player, Tabletop.Push)
    table.tick()
  }
  const live = yield* open
  for (let i = 0; i < 60; i++) advance(live)
  const start = live.checkpoint()
  const times: number[] = []
  let runs = 0
  for (let i = 0; i < 600; i++) {
    const before = performance.now()
    advance(live)
    times.push(performance.now() - before)
    if (live.read(({ run }) => run).fallen === count) runs++
  }
  const finish = live.checkpoint()
  const replay = yield* open
  replay.restore(start)
  for (const _ of times) advance(replay)
  assert.ok(replay.checkpoint() === finish, "3D solver replay diverged")
  assert.ok(runs > 0)
  times.sort((a, b) => a - b)
  const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
  console.table({
    tiles: count, completedRuns: runs, replayTicks: times.length,
    p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
    checkpointBytes: Buffer.byteLength(finish)
  })
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier3D.layer)))
