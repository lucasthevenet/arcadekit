import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Turns } from "arcadekit/turns"
import {
  Choose, Draft as Market, fruit, Keys, Next, Orchard, OrchardLogic, Pick, Restart, Table, TableView
} from "../examples/turns/turns.ts"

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

const fox = Player.Id.make("0")

it.effect("every Orchard Draft path settles in three rounds, and each one resumes from its checkpoint", () => Effect.gen(function*() {
  const story = yield* Story.simulate(OrchardLogic, { roster: [fox] })
  let matches = 0
  const outcomes = new Set<number>()
  const visit = () => {
    const m = story.model(Orchard)!
    const view = Market.view(m.turns)
    if (view.finished) {
      matches++
      outcomes.add(Math.sign(m.scores.Fox - m.scores.Hare))
      // One tick per decision the player makes: the Hare answers in the `step` of the same tick.
      assert.equal(story.state.tick, 6)
      assert.equal(view.round, 3)
      assert.ok(m.left && m.picks.Fox !== m.picks.Hare)
      return
    }
    const save = story.checkpoint()
    for (const decision of fruit) {
      story.restore(save)
      assert.equal(story.checkpoint(), save)
      story.submit(fox, Orchard, new Choose({ decision }))
      story.tick()
      if (view.phase === "Pick" && m.picks.Hare === decision) {
        assert.equal(story.events.at(-1)?.tag, "Unavailable")
        assert.deepEqual(story.model(Orchard), m)
      } else visit()
    }
    story.restore(save)
  }
  visit()
  assert.deepEqual(outcomes, new Set([1, 0, -1]))
  assert.equal(matches, 663)
}))

it("the table opens its harvest screen on the confirmed round and deals a new draft on restart", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(TableView, { actions: [Keys], roster: [fox] })
    yield* story.tick()
    assert.deepEqual(yield* story.model(Table), { dealt: 0, summary: false })
    // The Hare answered the simultaneous phase in the first tick of the session, without waiting for the Fox.
    assert.deepEqual(Market.view((yield* story.model(Orchard))!.turns).pending, ["Fox"])

    // A tap travels as a message to the table, which submits for the player in the next frame: two host ticks.
    yield* story.send(Table, new Pick({ decision: "Apple" }))
    yield* story.tick(2)
    assert.equal(Market.view((yield* story.model(Orchard))!.turns).phase, "Pick")
    assert.deepEqual(yield* story.model(Table), { dealt: 0, summary: false })

    // The key takes the same road, and the round it closes opens the harvest screen.
    yield* story.press(0, Keys.pear)
    assert.deepEqual(yield* story.model(Table), { dealt: 0, summary: true })
    const harvest = (yield* story.model(Orchard))!
    assert.ok(harvest.left !== null)
    assert.equal(Market.view(harvest.turns).round, 2)

    // While the harvest screen is up the cards are covered, so neither a key nor a tap reaches the draft.
    yield* story.press(0, Keys.plum)
    yield* story.send(Table, new Pick({ decision: "Plum" }))
    yield* story.tick(2)
    assert.deepEqual(yield* story.model(Orchard), harvest)

    yield* story.send(Table, new Next())
    yield* story.tick()
    assert.deepEqual(yield* story.model(Table), { dealt: 0, summary: false })

    // A new deal is a new session: the draft starts over, with no harvest and no points.
    yield* story.send(Table, new Restart())
    yield* story.tick(2)
    assert.deepEqual(yield* story.model(Table), { dealt: 1, summary: false })
    const dealt = (yield* story.model(Orchard))!
    assert.deepEqual(dealt.scores, { Fox: 0, Hare: 0 })
    assert.equal(dealt.left, null)
    assert.equal(Market.view(dealt.turns).round, 1)
  }))))
