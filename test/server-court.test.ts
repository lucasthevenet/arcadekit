/** Rally Bay's court: one paddle per member, a side the room gives nobody, serving and scoring. */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { Court, CourtLogic, Nudge, Pad, Paddle, room, Serve } from "../examples/server/server.ts"

const bay = (members: readonly string[] = ["0", "1"]) =>
  Story.simulate(CourtLogic, { seed: 7, roster: members.map(member => Player.Id.make(member)) })

/** Put the ball in play and reach the first tick it moves on. */
const rally = (story: Story.Story, by = "0") => {
  story.submit(Player.Id.make(by), Court, new Serve())
  story.tick(12)
}

describe("the court of Rally Bay", () => {
  it.effect("gives every member its own paddle and moves each with that member's own controls", () => Effect.gen(function*() {
    const story = yield* bay()
    story.tick()
    expect([...new Set(["0", "1"].map(member => story.model(Paddle, Player.Id.make(member))?.target))]).toEqual([200])

    story.hold(Player.Id.make("0"), Pad.hold, true)
    story.hold(Player.Id.make("0"), Pad.aim, -1)
    story.hold(Player.Id.make("1"), Pad.hold, true)
    story.hold(Player.Id.make("1"), Pad.aim, 1)
    story.tick(4)
    // Each paddle holds where its own player asked for, and the court moved the sides apart.
    expect(story.model(Paddle, Player.Id.make("0"))?.target).toBe(48)
    expect(story.model(Paddle, Player.Id.make("1"))?.target).toBe(352)
    expect(story.model(Court)!.coral.y).toBeLessThan(200)
    expect(story.model(Court)!.blue.y).toBeGreaterThan(200)
  }))

  it.effect("plays a side the room has given nobody, and more slowly than a member", () => Effect.gen(function*() {
    const story = yield* bay(["0"])
    rally(story)
    const was = story.model(Court)!
    story.tick(4)
    const now = story.model(Court)!
    // Blue has no paddle, so the court drifts it toward the ball at its own pace.
    expect(story.model(Paddle, Player.Id.make("1"))).toBeUndefined()
    expect(Math.abs(now.blue.y - was.blue.y)).toBeLessThanOrEqual(4 * 7)
    expect(now.blue.y).not.toBe(was.blue.y)
  }))

  it.effect("holds the rally until the serve lands, then moves the ball", () => Effect.gen(function*() {
    const story = yield* bay()
    story.tick()
    story.submit(Player.Id.make("0"), Court, new Serve())
    story.tick()
    const served = story.model(Court)!
    expect(served.playing).toBe(true)
    expect(served.serveAt).toBe(served.tick + 10)
    expect(served.dx).toBe(0)
    story.tick(10)
    expect(story.model(Court)!.dx).not.toBe(0)
    story.tick()
    expect(story.model(Court)!.x).not.toBe(400)
  }))

  it.effect("scores against the side the ball passed and ends the match at five", () => Effect.gen(function*() {
    const story = yield* bay(["0"])
    rally(story)
    for (let i = 0; i < 600 && story.model(Court)!.playing; i++) story.tick()
    const end = story.model(Court)!
    // Coral is played by nobody here as well, so whoever wins, the match stops at five.
    expect(Math.max(end.coral.score, end.blue.score)).toBe(5)
    expect(end.playing).toBe(false)
    expect(end.dx).toBe(0)
  }))

  it.effect("takes a nudge from a paddle's own view with no control held", () => Effect.gen(function*() {
    const story = yield* bay()
    story.tick()
    story.submit(Player.Id.make("1"), Paddle, new Nudge({ by: 46 }), Player.Id.make("1"))
    story.tick(3)
    expect(story.model(Paddle, Player.Id.make("1"))?.target).toBe(246)
    expect(story.model(Court)!.blue.y).toBeGreaterThan(200)
  }))

  it.effect("drops a member's paddle when the room releases it and plays that side itself", () => Effect.gen(function*() {
    const story = yield* bay()
    rally(story)
    expect(story.model(Paddle, Player.Id.make("1"))).toBeDefined()
    story.roster([Player.Id.make("0")])
    story.tick(2)
    expect(story.model(Paddle, Player.Id.make("1"))).toBeUndefined()
    expect(story.model(Court)!.playing).toBe(true)
  }))

  it.effect("stops the rally while the room holds nobody at all", () => Effect.gen(function*() {
    const story = yield* bay()
    rally(story)
    story.roster([])
    story.tick(2)
    expect(story.model(Court)!.playing).toBe(false)
  }))
})

describe("a page joining the court", () => {
  const wire = { match: room, signature: "court", maxPlayers: 2, dt: 1 / 30 }

  it("takes a serve pressed on the first tick after the link opens", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const host = yield* SessionHost.host(Session.online(CourtLogic, { room, seats: 1 }), {
        ...wire, authority: "bay"
      })
      const seat = yield* host.admit()
      const [mine, theirs] = yield* Transport.pair()
      yield* seat.serve(theirs)
      const client = yield* SessionHost.join(CourtLogic, mine, { ...wire, player: seat.player })
      // One press, sampled on the first tick of the page, while the start packet has only just been read.
      yield* client.tick({
        actions: { [Pad.serve.id]: { held: true, pressed: true } }, groups: [[Pad.serve.id]], messages: []
      })
      yield* Effect.yieldNow
      yield* Effect.orDie(host.advance())
      yield* client.settle
      const court = host.session.confirmed.nodes.find(node => node.path === "RallyBay")!.model as { playing: boolean }
      expect(court.playing).toBe(true)
    }))))
})
