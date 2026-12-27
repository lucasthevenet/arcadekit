import { strict as assert } from "node:assert"
import { Schema } from "effect"
import { Statechart } from "arcadekit/ai"
import { Bee, home } from "../packages/arcadekit/test/fixtures/ai/ai.ts"

// A shared pair of definitions with an independent schedule and board per agent.
const schedule = Statechart.make({
  name: "Shift", initial: "Foraging",
  states: {
    Foraging: { after: { ticks: 260, target: "Rest" } },
    Rest: { after: { ticks: 40, target: "Foraging" } }
  }
})
const colony = Schema.Array(Schema.Struct({ shift: schedule.schema, bee: Bee.schema }))
type Agents = typeof colony.Type
const encode = Schema.encodeSync(colony)
const decode = Schema.decodeUnknownSync(colony)
function step(agents: Agents): Agents {
  return agents.map(({ shift, bee }, i) => {
    const next = schedule.step(shift).state
    const flower = ([0, 1, 2] as const)[(i + bee.board.honey) % 3]!
    const result = Bee.step(bee, { wet: next.value === "Rest", flower })
    return { shift: next, bee: result.state }
  })
}

let agents: Agents = Array.from({ length: 1000 }, (_, i) => ({
  shift: { ...schedule.initial(), elapsed: i % 260 },
  bee: Bee.initial({ position: home, nectar: null, left: false, honey: 0 })
}))
for (let i = 0; i < 40; i++) agents = step(agents)
const start = JSON.stringify(encode(agents))
const times: number[] = []
for (let i = 0; i < 300; i++) {
  const before = performance.now()
  agents = step(agents)
  times.push(performance.now() - before)
}
let replay = decode(JSON.parse(start))
for (let i = 0; i < times.length; i++) replay = step(replay)
assert.deepEqual(agents, replay)
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  agents: agents.length, ticks: times.length, p50ms: percentile(0.5), p95ms: percentile(0.95),
  p99ms: percentile(0.99), checkpointBytes: Buffer.byteLength(start)
})
