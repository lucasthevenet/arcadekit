import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Answer, Ferry, Restart, Signal, type Lamp } from "../examples/dialogue/dialogue.ts"

const signal = (lamp: Lamp) => new Signal({ lamp })
const say = (reply: ConstructorParameters<typeof Answer>[0]["reply"]) => new Answer({ reply })
const begin = [
  say({ node: "welcome", turn: 0, choice: "help" }), signal("B"), signal("C"), signal("A"),
  say({ node: "lights", turn: 1, choice: "bell" })
]
const routes = [
  [...begin, say({ node: "chart", turn: 2, choice: "cove" }), signal("B"), signal("A"), signal("C"),
    say({ node: "cove", turn: 3, choice: "dock" }), new Restart()],
  [...begin, say({ node: "chart", turn: 2, choice: "village" }), signal("C"), signal("B"), signal("A"),
    say({ node: "village", turn: 3, choice: "dock" }), new Restart()]
]
type State = ReturnType<typeof Ferry.initial>

// Stagger complete trips across independent headless scenes, alternating ports.
function step(states: readonly State[], turn: number) {
  let claimed = 0
  const next = states.map((state, i) => {
    const route = routes[i % routes.length]!
    const frame = Ferry.step(state, { messages: [route[(turn + i) % route.length]!].map(Ferry.local) })
    if (!frame.events.some(e => e._tag === "Answered" || e._tag === "Flashed" || e._tag === "Restarted")) {
      throw new Error("Unexpected dialogue outcome")
    }
    if (frame.events.some(e => e._tag === "Claimed")) claimed++
    return frame.state
  })
  return { next, claimed }
}
const length = routes[0]!.length
let states = Array.from({ length: 64 }, (_, i) => {
  const route = routes[i % routes.length]!
  let s = Ferry.initial({})
  for (const message of route.slice(0, i % length)) s = Ferry.step(s, { messages: [message].map(Ferry.local) }).state
  return s
})
for (let i = 0; i < length * 4; i++) states = step(states, i).next
const saved = states.map(s => Ferry.checkpoint(s))
let claims = 0
const times: number[] = []
for (let i = 0; i < length * 30; i++) {
  const start = performance.now()
  const { next, claimed } = step(states, i)
  times.push(performance.now() - start)
  states = next
  claims += claimed
}
assert.equal(claims, 2 * 30 * states.length)
let restored = await Effect.runPromise(Effect.all(saved.map(checkpoint => Ferry.restore(checkpoint))))
let replayed = 0
for (let i = 0; i < times.length; i++) {
  const { next, claimed } = step(restored, i)
  restored = next
  replayed += claimed
}
assert.equal(replayed, claims)
assert.deepEqual(restored.map(s => Ferry.checkpoint(s)), states.map(s => Ferry.checkpoint(s)))
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  scenes: states.length, turns: times.length, claims,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: saved.reduce((sum, s) => sum + Buffer.byteLength(s), 0)
})
