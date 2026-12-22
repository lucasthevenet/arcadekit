/** A local tree joining a room: connecting, predicting, hearing a confirmed event, and losing the link. */
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Actions, Event, Message, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Story } from "arcadekit/testing"

class Push extends Message.player("Push") {}
class Pushed extends Event.make("Pushed", { by: Schema.String }) {}

const Pad = Actions.actions("room", { go: Actions.button([Actions.key("KeyG")]) })

const Race = Scene.simulation({
  name: "Race",
  messages: [Push],
  events: [Pushed],
  input: { go: Pad.go },
  model: Schema.Struct({ pushes: Schema.Int, ticks: Schema.Int })
})
const RaceLogic = Race.logic({
  init: () => ({ pushes: 0, ticks: 0 }),
  update: { Push: $ => $.evolve({ pushes: n => n + 1 }).emit(new Pushed({ by: $.player })) },
  step: $ => $.evolve({ ticks: n => n + 1 })
})

const Lobby = Scene.local({
  name: "Lobby", model: Schema.Struct({ said: Schema.Array(Schema.String) })
})
const LobbyLogic = Lobby.logic({
  uses: [Scene.optional(Race)],
  init: () => ({ said: [] }),
  children: () => ({ race: Session.online(RaceLogic, { room: "harbor", seats: 2 }) }),
  on: { Race: { Pushed: ($, { by }) => $.evolve({ said: said => [...said, by] }) } }
})
const RaceView = Screen.scene(RaceLogic).make({
  view: (h, model) => h.p.attrs({ class: "race" }).children(`${model.ticks}/${model.pushes}`)
})
const LobbyView = Screen.scene(LobbyLogic).make({
  view: (h, model) => h.div(
    h.p.attrs({ id: "status" }).children(`${h.links.race?.status ?? "none"}:${h.links.race?.member ?? "-"}`),
    h.p.attrs({ id: "said" }).children(model.said.join(",")),
    h.children.race(RaceView)
  )
})

/**
 * A room that hands one end of an in-process pair to the tree and hosts the other. The test drives the host, so the
 * two clocks stay in step: a host that ran away would settle ticks the tree had not reached.
 */
function room(member: string | null) {
  const served: { current?: SessionHost.Host } = {}
  const layer = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
    join: () =>
      Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        const host = yield* SessionHost.host(Session.online(RaceLogic, { room: "harbor", seats: 2 }), {
          match: "harbor", signature: "test", authority: "1"
        })
        yield* host.serve(member, there)
        served.current = host
        return { connection: here, member, signature: "test" }
      })
  })))
  /** One tick of the match as the room sees it: the other member idles. */
  const advance = Effect.suspend(() =>
    served.current === undefined ? Effect.void : Effect.orDie(served.current.advance({ "1": Actions.neutral })))
  return { layer, advance }
}

describe("a local tree on an online session", () => {
  it("reports connecting, then runs the match and hears its confirmed events once", () => {
    const harbor = room("0")
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 2 })
      // The room has not answered inside the first tick, so the simulation is not in the tree yet.
      yield* story.tick()
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("connecting")
      expect(yield* story.model(Race)).toBeUndefined()

      yield* Effect.sleep("30 millis")
      yield* story.tick()
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("live")
      expect((yield* story.view(Lobby))?.links.get("race")?.member).toBe("0")
      expect(yield* story.model(Race)).toBeDefined()

      // A player message from this machine travels in its frame and comes back as a confirmed event, once.
      yield* story.send(Race, new Push())
      for (let i = 0; i < 8; i++) {
        yield* story.tick()
        yield* harbor.advance
      }
      // Confirmed once, through the room, and heard once by the local scene above the session.
      expect((yield* story.model(Race))?.pushes).toBe(1)
      expect((yield* story.model(Lobby))?.said).toEqual(["0"])
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("predicts ahead of the confirmed tick and still holds one roster", () => {
    const harbor = room("0")
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 1 })
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      yield* story.tick(10)
      // Nothing confirmed, because the other member never submitted, yet the prediction kept the tree moving.
      expect((yield* story.model(Race))?.ticks).toBeGreaterThan(0)
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("live")
      expect((yield* story.model(Lobby))?.said).toEqual([])
    })).pipe(Effect.provide(harbor.layer)))
  })

  it("takes the simulation out of the tree when the link is lost, and says why", () => {
    let close: Effect.Effect<void> = Effect.void
    const cut = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
      join: () =>
        Effect.gen(function*() {
          const [here, there] = yield* Transport.pair()
          const served = yield* SessionHost.host(Session.online(RaceLogic, { room: "harbor", seats: 2 }), {
            match: "harbor", signature: "test", authority: "1"
          })
          yield* served.serve("0", there)
          close = here.close
          return { connection: here, member: "0", signature: "test" }
        })
    })))
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(LobbyView, { actions: [Pad], seats: 2 })
      yield* story.tick()
      yield* Effect.sleep("30 millis")
      yield* story.tick()
      expect((yield* story.view(Lobby))?.links.get("race")?.status).toBe("live")
      yield* close
      yield* story.tick(2)
      const link = (yield* story.view(Lobby))?.links.get("race")
      expect(link?.status).toBe("lost")
      expect(link?.reason).toMatch(/closed|Failure/i)
      expect(yield* story.model(Race)).toBeUndefined()
    })).pipe(Effect.provide(cut)))
  })
})
