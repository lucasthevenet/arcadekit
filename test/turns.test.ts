import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import type { Scene } from "arcadekit"
import { Turns } from "arcadekit/turns"
import { Choose, Draft as Market, Orchard, fruit, hare } from "../examples/turns/turns.ts"

const Draft = Turns.define({
  name: "Draft", players: ["A", "B", "C"], rounds: 2, decision: Schema.NumberFromString,
  phases: [{ id: "Bid", mode: "simultaneous", timeout: 2 }, { id: "Pick", timeout: 1 }]
})
const first = Draft.initial({ B: 3, C: 3 })
type Seat = typeof Draft.player.Type
const bid = (s: typeof first, player: Seat, turn = s.turn) =>
  Draft.submit(s, { player, turn, decision: player.charCodeAt(0) })
const act = (s: typeof first, player: Seat) => Result.getOrThrow(bid(s, player))
const rejected = (out: ReturnType<typeof bid>) => {
  assert.ok(Result.isFailure(out))
  assert.ok(Schema.is(Draft.failure)(out.failure))
  return out.failure._tag
}

it("simultaneous submissions are canonical before and after resolution", () => {
  assert.deepEqual(first.order, ["B", "C", "A"])
  const a = act(first, "A")
  assert.equal(a.resolved, null)
  assert.deepEqual(Draft.view(a.state).pending, ["B", "C"])
  assert.equal(rejected(bid(a.state, "A")), "AlreadySubmitted")
  const pair = act(a.state, "B").state
  assert.deepEqual(pair, act(act(first, "B").state, "A").state)
  const complete = act(pair, "C")
  assert.deepEqual(complete, act(act(act(first, "C").state, "A").state, "B"))
  assert.deepEqual(complete.resolved?.answers.map(a => a.player), ["B", "C", "A"])
  assert.deepEqual(complete.resolved?.missed, [])
  assert.deepEqual(Draft.view(complete.state).pending, ["B"])
  assert.equal(rejected(bid(complete.state, "C")), "OutOfTurn")
  assert.equal(rejected(bid(complete.state, "B", 1)), "Stale")
  assert.ok(Object.isFrozen(complete.resolved?.answers))
})

it("a restored timed vote resolves exactly once and reports only missing players", () => {
  const partial = Draft.step(act(first, "A").state)
  assert.equal(partial.state.remaining, 1)
  const encoded = Schema.encodeSync(Draft.schema)(partial.state)
  assert.equal(encoded.answers[0]!.decision, "65")
  const restored = Schema.decodeUnknownSync(Draft.schema)(JSON.parse(JSON.stringify(encoded)))
  const timeout = Draft.step(restored)
  assert.deepEqual(timeout, Draft.step(partial.state))
  assert.deepEqual(timeout.resolved?.missed, ["B", "C"])
  assert.equal(timeout.resolved?.answers[0]!.decision, 65)
  assert.equal(timeout.state.remaining, 1)
  assert.deepEqual(Draft.step(timeout.state).resolved?.missed, ["B"])
})

it("changing initiative preserves seats through the round, then stops at the round limit", () => {
  let s = Draft.initiative(Draft.step(Draft.step(first).state).state, { C: 4 })
  for (const player of ["B", "C", "A"] as const) s = act(s, player).state
  assert.equal(Draft.view(s).round, 2)
  assert.deepEqual(s.order, ["C", "A", "B"])
  for (const player of ["A", "B", "C", "C", "A", "B"] as const) s = act(s, player).state
  assert.equal(Draft.view(s).finished, true)
  assert.deepEqual(Draft.view(s).active, [])
  assert.equal(Draft.view(s).round, 2)
  assert.equal(rejected(bid(s, "A")), "Finished")
  assert.equal(Draft.step(s).state, s)
  assert.ok(Schema.is(Draft.schema)(s))
})

it("unlimited rounds and untimed phases advance only on submission", () => {
  const Solo = Turns.define({ name: "Solo", players: ["P"], decision: Schema.Null, phases: [{ id: "Play" }] })
  const s = Solo.initial()
  assert.equal(Solo.step(s).state, s)
  const next = Result.getOrThrow(Solo.submit(s, { player: "P", decision: null, turn: 1 })).state
  assert.equal(Solo.view(next).round, 2)
  assert.equal(next.remaining, null)
})

it("invalid definitions, malformed choices and inconsistent saves fail at the boundary", () => {
  const base = { name: "Test", players: ["A"], decision: Schema.Int, phases: [{ id: "P" }] }
  for (const invalid of [{ rounds: 0 }, { rounds: Number.MAX_SAFE_INTEGER }, { players: [] },
    { players: ["A", "A"] }, { phases: [] }, { phases: [{ id: "P", timeout: 0 }] },
    { phases: [{ id: "P" }, { id: "P" }] }]) assert.throws(() => Turns.define({ ...base, ...invalid }))
  assert.throws(() => Draft.initial({ A: Infinity }))
  assert.throws(() => Draft.submit(first, { player: "A", decision: 1, turn: 1, extra: true } as never))
  const answers = act(act(first, "A").state, "B").state.answers
  for (const patch of [
    { answers: [...answers].reverse() }, { answers: [answers[0], answers[0]] }, { turn: 2, remaining: 1, answers },
    { turn: 10 }, { remaining: 3 }, { remaining: null }, { next: ["B", "B", "C"] }, { order: ["A"] }
  ]) assert.throws(() => Draft.view({ ...first, ...patch } as typeof first))
})

it.effect("every Orchard Draft path can be restored halfway through a vote and settles exactly three rounds", () => Effect.gen(function*() {
  let matches = 0
  const outcomes = new Set<number>()
  const visit = (s: ReturnType<typeof Orchard.initial>): Effect.Effect<void, Scene.InvalidCheckpoint> => Effect.gen(function*() {
    const m = s.model
    const view = Market.view(m.turns)
    if (view.finished) {
      matches++
      outcomes.add(Math.sign(m.scores.Fox - m.scores.Hare))
      assert.equal(s.tick, 12)
      assert.equal(view.round, 3)
      assert.ok(m.left && m.picks.Fox !== m.picks.Hare)
      return
    }
    if (!view.pending.includes("Fox")) {
      const message = { messages: [hare(m)] }
      const next = Orchard.step(s, message)
      if (view.phase === "Predict") {
        const restored = yield* Orchard.restore(Orchard.checkpoint(s))
        assert.equal(Orchard.checkpoint(Orchard.step(restored, message).state), Orchard.checkpoint(next.state))
      }
      return yield* visit(next.state)
    }
    for (const decision of fruit) {
      const choice = new Choose({ choice: { turn: view.turn, player: "Fox", decision } })
      const next = Orchard.step(s, { messages: [choice] })
      if (view.phase === "Pick" && m.picks.Hare === decision) {
        assert.equal(next.events[0]!._tag, "Unavailable")
        assert.deepEqual(next.state.model, m)
      } else yield* visit(next.state)
    }
  })
  yield* visit(Orchard.initial({}))
  assert.deepEqual(outcomes, new Set([1, 0, -1]))
  assert.equal(matches, 663)
}))
