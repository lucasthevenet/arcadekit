/** The local host: what an effect may outlive, and what a tree refuses to host. */
import { Deferred, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Message, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Load extends Message.make("Load", {}) {}
class Loaded extends Message.make("Loaded", { input: { name: Schema.String } }) {}
class Toggle extends Message.make("Toggle", {}) {}

describe("the local host", () => {
  it("delivers an effect's result to the life of the scene that started it, and to no later one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const gate = yield* Deferred.make<string>()
      const Card = Scene.local({ name: "Card", model: Schema.Struct({ name: Schema.String }), messages: [Load, Loaded] })
      const CardLogic = Card.logic({
        init: () => ({ name: "none" }),
        update: {
          Load: $ => $.run(Effect.map(Deferred.await(gate), name => new Loaded({ name }))),
          Loaded: ($, { name }) => $.evolve({ name })
        }
      })
      const Table = Scene.local({ name: "Table", model: Schema.Struct({ open: Schema.Boolean }), messages: [Toggle] })
      const TableLogic = Table.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ card: model.open && Scene.child(CardLogic) }),
        update: { Toggle: $ => $.evolve({ open: open => !open }) }
      })
      const CardView = Screen.scene(CardLogic).make({ view: (h, model) => h.p.children(model.name) })
      const play = Story.run(Screen.scene(TableLogic).make({ view: h => h.div.children(h.children.card(CardView)) }))

      const kept = yield* play
      const reopened = yield* play
      for (const story of [kept, reopened]) {
        yield* story.send(Card, new Load())
        yield* story.tick()
      }
      yield* reopened.send(Table, new Toggle())
      yield* reopened.tick()
      yield* reopened.send(Table, new Toggle())
      yield* reopened.tick()
      yield* Deferred.succeed(gate, "Ada")
      yield* Effect.sleep("5 millis")
      yield* kept.tick()
      yield* reopened.tick(2)
      expect(yield* kept.model(Card)).toEqual({ name: "Ada" })
      expect(yield* reopened.model(Card)).toEqual({ name: "none" })
    }))))

  it("leaves an online session out of the tree until its room answers", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Sim = Scene.simulation({ name: "Sim", model: Schema.Struct({ n: Schema.Int }) })
      const SimLogic = Sim.logic({ init: () => ({ n: 0 }) })
      const Top = Scene.local({ name: "Top" })
      const TopLogic = Top.logic({ children: () => ({ sim: Session.online(SimLogic, { room: "harbor" }) }) })
      const TopView = Screen.scene(TopLogic).make({ view: h => h.div.children("online") })
      // A room that never answers. The tree keeps running and says so, instead of refusing to start.
      const waiting = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
        join: () => Effect.never
      })))
      const story = yield* Effect.provide(Story.run(TopView), waiting)
      yield* story.tick(3)
      expect((yield* story.view(Top))?.links.get("sim")?.status).toBe("connecting")
      expect(yield* story.model(Sim)).toBeUndefined()
    }))))
})
