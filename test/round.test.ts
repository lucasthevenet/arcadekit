/**
 * The 64-player round: a quorum of forty members, a countdown, and who may play this round.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { countdown as seconds, Pad, quorum, RoundGame } from "./fixtures/players/round.ts"

const ids = (count: number) => Array.from({ length: count }, (_, slot) => Player.Id.make(String(slot)))

/** The ticks of the countdown. */
const countdown = seconds * 60
type Running = Effect.Success<ReturnType<typeof counting>>

const phase = (story: Running) => story.read(round => round.phase)
const plays = (story: Running) => story.read(round => round.plays)
/** The tick the round starts in, while it counts down. */
const launchAt = (story: Running) => {
  const left = Math.round(story.read(round => round.launchIn) * 60)
  return left > 0 ? story.state.tick + left : undefined
}
/** Whether each entrant may play this round, by member. */
const eligible = (story: Running) => new Map(story.read(({ entrants }) => Effect.flatMap(entrants, all =>
  Effect.forEach(all, ({ player, eligible }) => Effect.map(eligible, may => [player, may] as const)))))

/** A round of forty members, in the tick that starts the countdown. */
const counting = (members = quorum) => Effect.gen(function*() {
  const story = yield* Story.simulate(RoundGame, { roster: ids(members) })
  story.tick()
  expect(phase(story)).toBe("Countdown")
  return story
})

describe("a sixty-four player round", () => {
  it.effect("waits until forty members are in the match and counts down from there", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RoundGame, { roster: ids(quorum - 1) })
    story.tick(2)
    expect(phase(story)).toBe("Waiting")
    expect(launchAt(story)).toBeUndefined()
    story.roster(ids(quorum))
    story.tick()
    expect(phase(story)).toBe("Countdown")
    // The countdown runs from the tick after the one in which the fortieth member arrives.
    expect(launchAt(story)).toBe(story.state.tick + countdown)
  }))

  it.effect("keeps the deadline the first forty set when more members arrive", () => Effect.gen(function*() {
    const story = yield* counting()
    const due = launchAt(story)
    story.roster(ids(64))
    story.tick(4)
    expect(launchAt(story)).toBe(due)
    expect(phase(story)).toBe("Countdown")
  }))

  it.effect("cancels the countdown when the match drops below forty and starts a fresh one when it fills again", () => Effect.gen(function*() {
    const story = yield* counting()
    story.roster(ids(quorum - 1))
    story.tick(2)
    expect(phase(story)).toBe("Waiting")
    expect(launchAt(story)).toBeUndefined()
    story.roster(ids(quorum))
    story.tick()
    expect(phase(story)).toBe("Countdown")
    expect(launchAt(story)).toBe(story.state.tick + countdown)
    // Nothing started while the match was short, even though the first countdown's due tick has long passed.
    story.tick(countdown - 1)
    expect(phase(story)).toBe("Countdown")
  }))

  it.effect("starts the round on the due tick and lets the members of that moment play", () => Effect.gen(function*() {
    const story = yield* counting(64)
    expect([...eligible(story).values()]).toEqual(Array(64).fill(false))
    story.tick(countdown - 1)
    expect(phase(story)).toBe("Countdown")
    story.tick()
    expect(phase(story)).toBe("Playing")
    expect(story.emitted).toHaveLength(1)
    expect([...eligible(story).values()]).toEqual(Array(64).fill(true))
    story.raise(Player.Id.make("0"), Pad.Play)
    story.raise(Player.Id.make("63"), Pad.Play)
    story.tick()
    expect(plays(story)).toBe(2)
  }))

  it.effect("admits a member after the launch that cannot play in the round it arrived for", () => Effect.gen(function*() {
    const story = yield* counting()
    story.tick(countdown)
    story.roster(ids(quorum + 1))
    story.tick()
    const late = Player.Id.make(String(quorum))
    expect(phase(story)).toBe("Playing")
    expect(eligible(story).get(late)).toBe(false)
    story.raise(late, Pad.Play)
    story.tick()
    expect(plays(story)).toBe(0)
  }))

  it.effect("gives the next holder of a member no eligibility the last one left behind", () => Effect.gen(function*() {
    const story = yield* counting()
    story.tick(countdown)
    expect(phase(story)).toBe("Playing")
    const seat = Player.Id.make("39")
    expect(eligible(story).get(seat)).toBe(true)
    // The room releases the member for a tick and hands it to somebody else, which is a fresh entrant.
    story.roster(ids(quorum - 1))
    story.tick(2)
    expect(eligible(story).has(seat)).toBe(false)
    story.roster(ids(quorum))
    story.tick(2)
    expect(eligible(story).get(seat)).toBe(false)
    story.raise(seat, Pad.Play)
    story.tick()
    expect(plays(story)).toBe(0)
  }))
})
