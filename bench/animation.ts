import { strict as assert } from "node:assert"
import { Schema } from "effect"
import { Pip } from "../test/fixtures/animation/animation.ts"

const flock = Schema.Array(Pip.schema)
function step(actors: typeof flock.Type, tick: number) {
  let catches = 0, weight = 0
  const next = actors.map((s, i) => {
    const change = Pip.step((tick + i) % 60 === 0 ? Pip.send(s, "Flap") : s)
    catches += change.markers.length
    for (const layer of Pip.sample(change.state, .5)) weight += layer.weight
    return change.state
  })
  return { next, catches, weight }
}
let actors: typeof flock.Type = Array.from({ length: 512 }, () => Pip.initial())
for (let i = 0; i < 60; i++) actors = step(actors, i).next
const saved = JSON.stringify(Schema.encodeSync(flock)(actors))
const times: number[] = []
let markers = 0
for (let i = 0; i < 180; i++) {
  const start = performance.now()
  const result = step(actors, i)
  times.push(performance.now() - start)
  assert.equal(result.weight, actors.length)
  markers += result.catches
  actors = result.next
}
let copy = Schema.decodeUnknownSync(flock)(JSON.parse(saved))
for (let i = 0; i < times.length; i++) copy = step(copy, i).next
assert.deepEqual(actors, copy)
assert.equal(markers, actors.length * 3)
times.sort((a, b) => a - b)
const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
console.table({ actors: actors.length, markers, p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99) })
