import assert from "node:assert/strict"
import { Effect } from "effect"
import type { Player } from "arcadekit"
import { Leaks, Property } from "arcadekit/testing"
import { Car, TrackLogic } from "../test/fixtures/multiplayer/multiplayer.ts"
import { finish, gates, openFlight } from "../test/fixtures/testing/testing.ts"

const properties = (runs: number) => Property.check(TrackLogic, {
  seed: 121, minTicks: 60, maxTicks: 60, runs, checkpointEvery: 15,
  invariant: now => now.state.roster.every(player => now.model(Car, player as Player.Id)!.ready >= 0)
})
const simulate = Leaks.check(t => Effect.gen(function*() {
  const flight = yield* openFlight("storm")
  t.track("network", () => !flight.network.closed)
  for (let i = 0; i < finish; i++) yield* flight.step("auto")
  assert.equal(flight.state.model.score, gates.length)
  return flight.network.downstream
}))

await Effect.runPromise(properties(8))
await Effect.runPromise(simulate)
const start = performance.now()
const result = await Effect.runPromise(properties(200))
const elapsed = performance.now() - start
console.log(`${result.runs} generated 60-tick races with four restores each in ${elapsed.toFixed(1)} ms`)
const times = []
let delivered = 0, lost = 0
for (let i = 0; i < 100; i++) {
  const start = performance.now()
  const stats = await Effect.runPromise(simulate)
  times.push(performance.now() - start)
  delivered += stats.delivered
  lost += stats.lost
}
times.sort((a, b) => a - b)
console.log(`100 flights, ${finish * times.length} samples, ${delivered} delivered packets and ${lost} lost`)
console.log(`Device, scene, simulated transport and cleanup per flight (ms)   median ${times[50]!.toFixed(3)}   p95 ${times[95]!.toFixed(3)}`)
