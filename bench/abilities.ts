import { strict as assert } from "node:assert"
import { Result, Schema } from "effect"
import { Ability } from "arcadekit/abilities"

const Kit = Ability.define({
  name: "Gardener",
  resources: { light: 6 }, groups: { weather: 12 },
  abilities: {
    Rain: { group: "weather", cooldown: 18 },
    Sunbeam: {
      target: Schema.Int, windup: 6, channel: { pulses: 3, every: 4 }, recovery: 3,
      cost: { light: 2 }, cooldown: 25, charges: { max: 2, recharge: 30 }, group: "weather"
    }
  }
})
const garden = Schema.Array(Kit.schema)
type Garden = typeof garden.Type

// Stagger casts so every tick includes new requests, active channels, recovery and recharge.
function step(actors: Garden, tick: number) {
  let pulses = 0
  const next = actors.map((state, i) => {
    const phase = (tick + i) % 30
    if (phase === 0) state = Result.getOrThrow(Kit.cast(state, { _tag: "Sunbeam", target: i }))
    if (phase === 20) state = Kit.gain(state, "light", 2)
    const frame = Kit.step(state)
    if (frame.pulse) pulses++
    return frame.state
  })
  return { next, pulses }
}

let actors: Garden = Array.from({ length: 512 }, () => Kit.initial())
for (let tick = 0; tick < 60; tick++) actors = step(actors, tick).next
const encode = Schema.encodeSync(garden)
const checkpoint = JSON.stringify(encode(actors))
const times: number[] = []
let pulses = 0
for (let tick = 0; tick < 300; tick++) {
  const start = performance.now()
  const frame = step(actors, tick)
  times.push(performance.now() - start)
  pulses += frame.pulses
  actors = frame.next
}
let restored = Schema.decodeUnknownSync(garden)(JSON.parse(checkpoint))
let replayed = 0
for (let tick = 0; tick < times.length; tick++) {
  const frame = step(restored, tick)
  replayed += frame.pulses
  restored = frame.next
}
assert.equal(pulses, actors.length * 3 * times.length / 30)
assert.equal(replayed, pulses)
assert.deepEqual(restored, actors)
assert.equal(JSON.stringify(encode(actors)), checkpoint)
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  actors: actors.length, ticks: times.length, pulses,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: Buffer.byteLength(checkpoint)
})
