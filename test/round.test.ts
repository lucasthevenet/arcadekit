import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { countdown, Play, Round, RoundStarted } from "../examples/players/round.ts"

const roster = (count: number, first = "0"): readonly Player.Status[] =>
  Array.from({ length: 64 }, (_, slot) => slot < count
    ? { slot, member: Player.Id.make(slot === 0 ? first : String(slot)), present: true }
    : { slot, member: null, present: false })

function beforeLaunch() {
  let state = Round.initial({}, { players: roster(39) })
  state = Round.step(state, { roster: roster(40) }).state
  assert.equal(state.model.phase, "Countdown")
  for (let i = 1; i < countdown; i++) state = Round.step(state).state
  return state
}

it.effect("dropping below 40 cancels the countdown before or exactly on its due tick", () =>
  Effect.gen(function*() {
    const early = Round.step(Round.initial({}, { players: roster(40) }), { roster: roster(39) })
    assert.equal(early.state.model.phase, "Waiting")
    assert.equal(early.state.timers.length, 0)
    const state = yield* Round.restore(Round.checkpoint(beforeLaunch()))
    const due = Round.step(state, { roster: roster(39) })
    assert.equal(due.scheduled[0]!.key, "launch")
    assert.deepEqual(due.events, [])
    assert.equal(due.state.model.phase, "Waiting")
    const next = Round.step(due.state, { roster: roster(40) }).state
    assert.equal(next.timers[0]!.at, next.tick + countdown)
  }))

it("24 arrivals join the original countdown and a replacement cannot inherit eligibility", () => {
  const launch = Round.step(beforeLaunch(), { roster: roster(64) })
  assert.deepEqual(launch.events, [new RoundStarted()])
  assert.equal(launch.state.model.participants.length, 64)
  const play = (slot: number) => ({ player: { slot }, message: new Play() })
  const next = Round.step(launch.state, { roster: roster(64, "new"), messages: [play(0), play(63)] })
  assert.equal(next.receipts.length, 2)
  assert.equal(next.state.model.plays, 1)
  assert.equal(next.state.model.participants[0], "0")
})

it("an admission after launch may connect but cannot play in the current round", () => {
  const launch = Round.step(beforeLaunch())
  const late = Round.step(launch.state, {
    roster: roster(41), messages: [{ player: { slot: 40 }, message: new Play() }]
  })
  assert.equal(late.state.players[40]!.present, true)
  assert.equal(late.state.model.plays, 0)
})
