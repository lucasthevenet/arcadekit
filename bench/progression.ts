import { strict as assert } from "node:assert"
import { Result, Schema } from "effect"
import { Progression } from "arcadekit/progression"

const Pilot = Progression.define({
  name: "Pilot",
  levels: Array.from({ length: 128 }, (_, i) => ({ xp: i * 10, points: 1 })),
  skills: { Lift: { costs: [1, 2, 3] }, Glide: { costs: [1], requires: { Lift: 1 } } }
})
const squad = Schema.Array(Pilot.schema)
type Squad = typeof squad.Type

// Stagger level crossings and purchases. Each pilot completes one upgrade cycle every 30 ticks.
function step(actors: Squad, tick: number) {
  let levels = 0
  const next = actors.map((actor, i) => {
    const gain = Pilot.gain(actor, 3)
    levels += gain.levels.length
    const state = gain.state
    switch ((tick + i) % 30) {
      case 0: return Result.getOrThrow(Pilot.train(state, "Lift"))
      case 5: return Result.getOrThrow(Pilot.train(state, "Glide"))
      case 10: return Result.getOrThrow(Pilot.train(state, "Lift"))
      case 15: return Result.getOrThrow(Pilot.refund(state, "Lift"))
      case 20: return Pilot.respec(state)
      default: return state
    }
  })
  return { next, levels }
}

let actors: Squad = Array.from({ length: 512 }, (_, i) => {
  // Reconstruct the start of each pilot's first cycle.
  let state = Pilot.initial(30 + i % 10)
  for (let tick = 0; tick < i % 30; tick++) state = step([state], tick).next[0]!
  return state
})
for (let tick = 0; tick < 30; tick++) actors = step(actors, tick).next
const encode = Schema.encodeSync(squad)
const checkpoint = JSON.stringify(encode(actors))
const times: number[] = []
let levels = 0
for (let tick = 0; tick < 300; tick++) {
  const start = performance.now()
  const frame = step(actors, tick)
  times.push(performance.now() - start)
  levels += frame.levels
  actors = frame.next
}
let restored = Schema.decodeUnknownSync(squad)(JSON.parse(checkpoint))
let replayed = 0
for (let tick = 0; tick < times.length; tick++) {
  const frame = step(restored, tick)
  replayed += frame.levels
  restored = frame.next
}
assert.equal(levels, actors.length * times.length * 3 / 10)
assert.equal(replayed, levels)
assert.deepEqual(restored, actors)
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  actors: actors.length, ticks: times.length, levels,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: Buffer.byteLength(checkpoint)
})
