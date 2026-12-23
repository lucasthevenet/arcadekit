import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Answer, Ferry, FerryLogic, Restart, Signal, type Lamp } from "../examples/dialogue/dialogue.ts"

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
const open = (resume?: string) =>
  Effect.runSync(Session.run(Session.local(FerryLogic, resume === undefined ? {} : { resume })))
type Ferries = readonly ReturnType<typeof open>[]

// Stagger complete trips across independent headless sessions, alternating ports.
function step(games: Ferries, turn: number) {
  let claimed = 0
  for (const [i, game] of games.entries()) {
    const route = routes[i % routes.length]!
    game.send("0", Ferry.name, route[(turn + i) % route.length]!)
    Effect.runSync(game.tick())
    const facts = game.drain().map(fact => fact.tag)
    if (!facts.some(tag => tag === "Answered" || tag === "Flashed" || tag === "Restarted")) {
      throw new Error("Unexpected dialogue outcome")
    }
    if (facts.includes("Claimed")) claimed++
  }
  return claimed
}
const length = routes[0]!.length
const games: Ferries = Array.from({ length: 64 }, (_, i) => {
  const route = routes[i % routes.length]!
  const game = open()
  for (const message of route.slice(0, i % length)) {
    game.send("0", Ferry.name, message)
    Effect.runSync(game.tick())
  }
  return game
})
for (let i = 0; i < length * 4; i++) step(games, i)
const saved = games.map(game => game.checkpoint())
let claims = 0
const times: number[] = []
for (let i = 0; i < length * 30; i++) {
  const start = performance.now()
  claims += step(games, i)
  times.push(performance.now() - start)
}
assert.equal(claims, 2 * 30 * games.length)
// Every trip runs again from its checkpoint, which must land on the same bytes.
const restored: Ferries = saved.map(checkpoint => open(checkpoint))
let replayed = 0
for (let i = 0; i < times.length; i++) replayed += step(restored, i)
assert.equal(replayed, claims)
assert.deepEqual(restored.map(game => game.checkpoint()), games.map(game => game.checkpoint()))
times.sort((a, b) => a - b)
const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
console.table({
  scenes: games.length, turns: times.length, claims,
  p50ms: percentile(0.5), p95ms: percentile(0.95), p99ms: percentile(0.99),
  checkpointBytes: saved.reduce((sum, s) => sum + Buffer.byteLength(s), 0)
})
