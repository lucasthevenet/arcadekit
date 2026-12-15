import { strict as assert } from "node:assert"
import { Result, Schema } from "effect"
import { Turns } from "arcadekit/turns"

const seat = ["A", "B", "C", "D"] as const
const draft = Turns.define({
  name: "Draft", players: seat, decision: Schema.Int,
  phases: [{ id: "Forecast", mode: "simultaneous" }, { id: "Pick" }]
})
function step(s: typeof draft.schema.Type, tick: number) {
  const { turn, pending } = draft.view(s)
  const player = pending[tick % pending.length]!
  return Result.getOrThrow(draft.submit(s, { turn, player, decision: tick })).state
}
let games = Array.from({ length: 128 }, (_, i) => {
  let s = draft.initial()
  for (let n = 0; n < 32 + i % 8; n++) s = step(s, n)
  return s
})
const schema = Schema.Array(draft.schema)
const saved = JSON.stringify(Schema.encodeSync(schema)(games))
const times: number[] = []
for (let tick = 0; tick < 240; tick++) {
  const start = performance.now()
  games = games.map(s => step(s, tick))
  times.push(performance.now() - start)
}
let replay = Schema.decodeUnknownSync(schema)(JSON.parse(saved))
for (let tick = 0; tick < times.length; tick++) replay = replay.map(s => step(s, tick))
assert.deepEqual(replay, games)
assert.ok(games.every(s => draft.view(s).round === 35))
times.sort((a, b) => a - b)
const ms = (p: number) => +times[Math.ceil(p * times.length) - 1]!.toFixed(3)
console.table({ games: games.length, submissions: games.length * times.length,
  p50ms: ms(.5), p95ms: ms(.95), p99ms: ms(.99), bytes: Buffer.byteLength(saved) })
