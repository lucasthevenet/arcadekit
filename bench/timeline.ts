import { strict as assert } from "node:assert"
import { Crossing } from "../packages/arcadekit/test/fixtures/timeline/timeline.ts"

const times: number[] = []
let total = 0
for (let run = 0; run < 120; run++) {
  let s = Crossing.initial()
  const start = performance.now()
  let sum = 0, cues = 0
  for (let tick = 0; tick < Crossing.duration; tick++) {
    const values = Crossing.sample(s, .5)
    sum += values.x + values.moon
    const next = Crossing.advance(s)
    cues += next.cues.length
    s = next.state
  }
  if (run >= 20) times.push(performance.now() - start)
  if (!run) total = sum
  assert.equal(total, sum)
  assert.equal(cues, 4)
  assert.equal(s.status, "Finished")
}
times.sort((a, b) => a - b)
console.table({ ticks: Crossing.duration, runs: times.length, p50ms: times[49], p95ms: times[94], p99ms: times[98] })
