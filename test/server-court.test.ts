/** Rally Bay's court: one paddle per member, a side the room gives nobody, serving and scoring. */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { CourtGame, Pad, room } from "./fixtures/server/server.ts"

const one = Player.Id.make("0"), two = Player.Id.make("1")

const bay = (roster: readonly Player.Id[] = [one, two]) => Effect.map(
  Story.simulate(CourtGame, { seed: 7, roster }),
  story => ({
    ...story,
    court: () => story.read(({ ball, paddles: { coral, blue }, playing, score, serving, velocity }) => Effect.all({
      ball, playing, score, serving, velocity,
      coral: Effect.all({ player: coral.player, goal: coral.goal, y: coral.y }),
      blue: Effect.all({ player: blue.player, goal: blue.goal, y: blue.y })
    })),
    /** Put the ball in play, a third of a second after the serve. */
    rally() {
      story.raise(one, Pad.Serve)
      story.tick(22)
    }
  }))

describe("the court of Rally Bay", () => {
  it.effect("gives every member its own paddle and moves each with that member's own controls", () => Effect.gen(function*() {
    const story = yield* bay()
    story.tick()
    expect(story.court()).toMatchObject({ coral: { player: one, goal: 200 }, blue: { player: two, goal: 200 } })

    story.hold(one, Pad.Hold, true)
    story.hold(one, Pad.Aim, -1)
    story.hold(two, Pad.Hold, true)
    story.hold(two, Pad.Aim, 1)
    story.tick(4)
    // Each paddle goes where its own player asked for, and takes its time.
    const { coral, blue } = story.court()
    expect(coral.goal).toBe(48)
    expect(blue.goal).toBe(352)
    expect(coral.y).toBeCloseTo(160)
    expect(blue.y).toBeCloseTo(240)
  }))

  it.effect("plays a side the room has given nobody, and more slowly than a member", () => Effect.gen(function*() {
    const story = yield* bay([one])
    story.rally()
    const was = story.court()
    story.tick(4)
    const now = story.court()
    // Nobody plays blue, so the court drifts it toward the ball at its own pace.
    expect(now.blue.player).toBeUndefined()
    expect(Math.abs(now.blue.y - was.blue.y)).toBeLessThanOrEqual(4 * 3.5 + 1e-9)
    expect(now.blue.y).not.toBe(was.blue.y)
  }))

  it.effect("holds the rally until the serve lands, then moves the ball", () => Effect.gen(function*() {
    const story = yield* bay()
    story.tick()
    story.raise(one, Pad.Serve)
    story.tick()
    const served = story.court()
    expect(served.playing).toBe(true)
    expect(served.serving).toBeCloseTo(19 / 60)
    expect(served.velocity.x).toBe(0)
    story.tick(19)
    expect(story.court().velocity.x).not.toBe(0)
    story.tick()
    expect(story.court().ball.x).not.toBe(400)
  }))

  it.effect("scores against the side the ball passed and ends the match at five", () => Effect.gen(function*() {
    const story = yield* bay([one])
    story.rally()
    for (let i = 0; i < 6000 && story.court().playing; i++) story.tick()
    const { playing, score, velocity } = story.court()
    // The player of coral never moves, so somebody misses in the end, and the match stops at five.
    expect(Math.max(score.coral, score.blue)).toBe(5)
    expect(playing).toBe(false)
    expect(velocity.x).toBe(0)
  }))

  it.effect("takes a nudge from a paddle's own view with no control held", () => Effect.gen(function*() {
    const story = yield* bay()
    story.tick()
    story.raise(two, Pad.Nudge({ by: 46 }))
    story.tick(3)
    const { coral, blue } = story.court()
    expect(blue.goal).toBe(246)
    expect(blue.y).toBeGreaterThan(200)
    expect(coral.goal).toBe(200)
  }))

  it.effect("takes a side back when the room releases its member, and plays it itself", () => Effect.gen(function*() {
    const story = yield* bay()
    story.rally()
    expect(story.court().blue.player).toBe(two)
    story.roster([one])
    story.tick(2)
    const { blue, playing } = story.court()
    expect(blue.player).toBeUndefined()
    expect(playing).toBe(true)
  }))

  it.effect("stops the rally while the room holds nobody at all", () => Effect.gen(function*() {
    const story = yield* bay()
    story.rally()
    story.roster([])
    story.tick(2)
    expect(story.court()).toMatchObject({ playing: false, velocity: { x: 0, y: 0 } })
  }))
})

describe("a page joining the court", () => {
  const wire = { match: room, signature: "court", maxPlayers: 2, dt: 1 / 30 }

  it("takes a serve pressed on the first tick after the link opens", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(Session.online(CourtGame, { room, seats: 1 }), {
        ...wire, authority: "bay"
      })
      const seat = yield* host.admit()
      const [mine, theirs] = yield* Transport.pair()
      yield* seat.serve(theirs)
      const client = yield* SessionHost.join(CourtGame, mine, { ...wire, player: seat.player })
      // One press, sampled on the first tick of the page, while the start packet has only just been read.
      yield* client.tick({
        actions: { [Pad.Serve.id]: { held: true, pressed: true } }, groups: [[Pad.Serve.id]], messages: []
      })
      yield* Effect.yieldNow
      yield* Effect.orDie(host.advance())
      yield* client.settle
      expect(host.session.confirmed.game.read(court => court.playing)).toBe(true)
    }))))
})
