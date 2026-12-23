/**
 * The 64-player round: a quorum of forty members, a countdown, and who may play this round.
 *
 * A scene sees a roster change at the commit that follows it, so the quorum the round reads is the roster of
 * the tick before.
 */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { countdown, Entrant, Play, quorum, Round, RoundLogic } from "../examples/players/round.ts"

const ids = (count: number) => Array.from({ length: count }, (_, slot) => Player.Id.make(String(slot)))

/** When the round means to launch, as the commit holds the timer. */
const launchAt = (story: Story.Story) =>
  story.state.nodes.find(node => node.path === "Round")!.timers.find(timer => timer.key === "launch")?.due

/** Members the round has admitted to this round, which is every entrant that heard the start. */
const eligible = (story: Story.Story) =>
  story.state.nodes.filter(node => node.path.includes("Entrant:") && (node.model as { eligible: boolean }).eligible)

/** A round of forty members, one tick after the countdown started. */
const counting = (members = quorum) => Effect.gen(function*() {
  const story = yield* Story.simulate(RoundLogic, { roster: ids(members) })
  story.tick()
  expect(story.model(Round)!.phase).toBe("Countdown")
  return story
})

describe("a sixty-four player round", () => {
  it.effect("waits until forty members are in the match and counts down from there", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RoundLogic, { roster: ids(quorum - 1) })
    story.tick(2)
    expect(story.model(Round)!.phase).toBe("Waiting")
    expect(launchAt(story)).toBeUndefined()
    story.roster(ids(quorum))
    // The fortieth member joins the roster at this tick's commit, so the round reads the quorum on the next one.
    story.tick()
    expect(story.model(Round)!.phase).toBe("Waiting")
    story.tick()
    expect(story.model(Round)!.phase).toBe("Countdown")
    expect(launchAt(story)).toBe(story.state.tick + countdown)
  }))

  it.effect("keeps the deadline the first forty set when more members arrive", () => Effect.gen(function*() {
    const story = yield* counting()
    const due = launchAt(story)
    story.roster(ids(64))
    story.tick(4)
    expect(launchAt(story)).toBe(due)
    expect(story.model(Round)!.phase).toBe("Countdown")
  }))

  it.effect("cancels the countdown when the match drops below forty and starts a fresh one when it fills again", () => Effect.gen(function*() {
    const story = yield* counting()
    story.roster(ids(quorum - 1))
    story.tick(2)
    expect(story.model(Round)!.phase).toBe("Waiting")
    expect(launchAt(story)).toBeUndefined()
    story.roster(ids(quorum))
    story.tick(2)
    expect(story.model(Round)!.phase).toBe("Countdown")
    expect(launchAt(story)).toBe(story.state.tick + countdown)
    // Nothing started while the match was short, even though the first countdown's due tick has long passed.
    story.tick(countdown - 2)
    expect(story.model(Round)!.phase).toBe("Countdown")
  }))

  it.effect("starts the round on the due tick and lets the members of that moment play", () => Effect.gen(function*() {
    const story = yield* counting(64)
    expect(eligible(story)).toHaveLength(0)
    story.tick(countdown - 1)
    expect(story.model(Round)!.phase).toBe("Countdown")
    story.tick()
    expect(story.model(Round)!.phase).toBe("Playing")
    expect(story.events.filter(fact => fact.tag === "RoundStarted")).toHaveLength(1)
    expect(eligible(story)).toHaveLength(64)
    story.submit(Player.Id.make("0"), Entrant, new Play(), Player.Id.make("0"))
    story.submit(Player.Id.make("63"), Entrant, new Play(), Player.Id.make("63"))
    story.tick()
    expect(story.model(Round)!.plays).toBe(2)
  }))

  it.effect("admits a member after the launch that cannot play in the round it arrived for", () => Effect.gen(function*() {
    const story = yield* counting()
    story.tick(countdown - 1)
    story.roster(ids(quorum + 1))
    story.tick(2)
    const late = Player.Id.make(String(quorum))
    expect(story.model(Round)!.phase).toBe("Playing")
    expect(story.model(Entrant, late)).toEqual({ eligible: false })
    story.submit(late, Entrant, new Play(), late)
    story.tick()
    expect(story.model(Round)!.plays).toBe(0)
  }))

  it.effect("gives the next holder of a member no eligibility the last one left behind", () => Effect.gen(function*() {
    const story = yield* counting()
    story.tick(countdown)
    expect(story.model(Round)!.phase).toBe("Playing")
    const seat = Player.Id.make("39")
    expect(story.model(Entrant, seat)).toEqual({ eligible: true })
    // The room releases the member for a tick and hands it to somebody else, which is a fresh entrant.
    story.roster(ids(quorum - 1))
    story.tick(2)
    expect(story.model(Entrant, seat)).toBeUndefined()
    story.roster(ids(quorum))
    story.tick(2)
    expect(story.model(Entrant, seat)).toEqual({ eligible: false })
    story.submit(seat, Entrant, new Play(), seat)
    story.tick()
    expect(story.model(Round)!.plays).toBe(0)
  }))
})
