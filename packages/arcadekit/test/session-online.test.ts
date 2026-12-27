/** A page joining a room: connecting, predicting, hearing what was confirmed, and losing the link. */
import { type Context, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { Story } from "arcadekit/testing"
import { many, openHost } from "./hosting.ts"

class Pushed extends Message.make("Pushed", { by: Schema.String }) {}

const Pad = Input.actions("Room", { Push: Input.button() })
const PadKeys = Input.bind(Pad, { Push: [Input.key("KeyG")] })

class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*() {
    const pushes = yield* Node.state(0), ticks = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Pad.Push), ({ by: player }) =>
      Effect.andThen(pushes.update(n => n + 1), Node.announce(new Pushed({ by: player }))))
    yield* Node.process(ticks.update(n => n + 1))
    return { pushes: pushes.get, ticks: ticks.get }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Pushed] })

class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*() {
    const race = yield* Session.add("Race", RaceGame, { at: Session.room("harbor") })
    const said = yield* Node.state<readonly string[]>([])
    yield* Node.connect(race.heard(Pushed), ({ by }) => said.update(all => [...all, by]))
    return { race, said: said.get }
  })
}) {}
const RaceView = Browser.node(Race, Effect.fnUntraced(function*(h, race) {
  return h.p.attrs({ class: "race" }).children(`${yield* race.ticks}/${yield* race.pushes}`)
}))
const LobbyView = Browser.node(Lobby, (h, { race }) => h.div(h.session(race, RaceView)))

const hosting = openHost(many(RaceGame, { room: "harbor", seats: 2 }))

/**
 * A room that hands one end of an in-process pair to the page and hosts the other. The test drives the host, so the
 * two clocks stay in step: a host that ran away would settle ticks the page had not reached. It takes a moment to answer.
 */
function room(member: string | null) {
  let host: Effect.Success<typeof hosting> | undefined, mine: Transport.Connection | undefined
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      yield* Effect.sleep("5 millis")
      const [here, there] = yield* Transport.pair()
      host = yield* hosting
      mine = there
      yield* host.meet(member, there)
      return here
    })
  }))
  return {
    layer,
    /** One tick of the match as the room sees it: the other member idles. */
    advance: Effect.suspend(() => host ? Effect.orDie(host.advance({ "1": Input.neutral })) : Effect.void),
    cut: Effect.suspend(() => mine ? mine.close : Effect.void)
  }
}

/** Wait until the page is in the room. How long that takes is up to the machine. */
const joined = (story: Story.Local<Context.Service.Shape<typeof Lobby>>) => Effect.gen(function*() {
  for (let i = 0; (yield* story.read(lobby => lobby.race.link)).status !== "live"; i++) {
    if (i === 1000) throw new Error("The page never joined the room")
    yield* Effect.sleep("1 millis")
  }
})

/** Let what was sent arrive. It takes turns of this machine and no time, so these are turns, however long one is. */
const arrives = Effect.replicateEffect(Effect.sleep("1 millis"), 5)

describe("a page on an online session", () => {
  it("reports connecting, then runs the match and hears what it confirmed once", () => {
    const harbor = room("0")
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }])))
      const link = story.read(lobby => lobby.race.link)
      yield* story.tick()
      // The room has not answered yet, so there is no game to look at.
      expect(yield* link).toMatchObject({ status: "connecting", member: null })
      expect(yield* story.look(Race, race => race.ticks)).toBeUndefined()

      yield* joined(story)
      yield* story.tick()
      expect(yield* link).toMatchObject({ status: "live", member: "0" })
      expect(yield* story.look(Race, race => race.ticks)).toBeDefined()

      // A click on this machine travels in its frame, and what the game said about it comes back confirmed, once.
      yield* story.click(Race, Pad.Push)
      for (let i = 0; i < 8; i++) {
        yield* story.tick()
        yield* harbor.advance
      }
      // Confirmed once, through the room, and heard once by the node above the session.
      expect(yield* story.look(Race, race => race.pushes)).toBe(1)
      expect(yield* story.read(lobby => lobby.said)).toEqual(["0"])
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("predicts ahead of the confirmed tick and hears nothing before it is confirmed", () => {
    const harbor = room("0")
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.tick()
      yield* joined(story)
      yield* story.click(Race, Pad.Push)
      yield* story.tick(10)
      // Nothing is confirmed, because the other member never submitted, yet the prediction kept the game moving.
      expect(yield* story.look(Race, race => race.ticks)).toBeGreaterThan(0)
      expect(yield* story.look(Race, race => race.pushes)).toBe(1)
      expect(yield* story.read(lobby => lobby.race.link)).toMatchObject({ status: "live" })
      expect(yield* story.read(lobby => lobby.race.tick)).toBe(0)
      expect(yield* story.read(lobby => lobby.said)).toEqual([])
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("has no game to show once the link is lost, and says why", () => {
    const harbor = room("0")
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }])))
      const link = story.read(lobby => lobby.race.link)
      yield* story.tick()
      yield* joined(story)
      yield* story.tick()
      expect((yield* link).status).toBe("live")
      yield* harbor.cut
      yield* arrives
      yield* story.tick(2)
      expect(yield* link).toMatchObject({ status: "lost", reason: expect.stringMatching(/closed|Failure/i) })
      expect(yield* story.look(Race, race => race.ticks)).toBeUndefined()
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("hears what the room confirmed right before the link broke", () => {
    const harbor = room("0")
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }])))
      yield* story.tick()
      yield* joined(story)
      yield* story.tick()
      yield* story.click(Race, Pad.Push)
      yield* story.tick()
      // The confirmed tick and the end of the link reach the page in one tick.
      yield* Effect.replicateEffect(harbor.advance, 4)
      yield* harbor.cut
      yield* arrives
      expect(yield* story.read(lobby => lobby.said)).toEqual([])
      yield* story.tick()
      expect(yield* story.read(lobby => lobby.race.link)).toMatchObject({ status: "lost" })
      expect(yield* story.read(lobby => lobby.said)).toEqual(["0"])
    })).pipe(Effect.provide(harbor.layer)))
  })
})
