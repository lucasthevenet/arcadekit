/** The local host: what an effect may outlive, and what a tree refuses to host. */
import { Deferred, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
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
      const CardView = Browser.scene(CardLogic).make({ view: (h, model) => h.p.children(model.name) })
      const play = Story.run(Browser.scene(TableLogic).make({ view: h => h.div.children(h.children.card(CardView)) }))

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

  it("refuses to send from a scene that is not there, so a test cannot pass for nothing", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Door = Scene.local({ name: "Door", messages: [Toggle] })
      const Hall = Scene.local({ name: "Hall" })
      const story = yield* Story.run(Browser.scene(Hall.logic({})).make({ view: h => h.div.children("empty") }))
      const exit = yield* Effect.exit(story.send(Door, new Toggle()))
      expect(String(exit)).toContain("No Door to send from")
    }))))

  it("leaves an online session out of the tree until its room answers", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Sim = Scene.simulation({ name: "Sim", model: Schema.Struct({ n: Schema.Int }) })
      const SimLogic = Sim.logic({ init: () => ({ n: 0 }) })
      const Top = Scene.local({ name: "Top" })
      const TopLogic = Top.logic({ children: () => ({ sim: Session.online(SimLogic, { room: "harbor" }) }) })
      const TopView = Browser.scene(TopLogic).make({ view: h => h.div.children("online") })
      // A room that never answers. The tree keeps running and says so, instead of refusing to start.
      const waiting = Layer.effect(Session.Transport)(Effect.succeed(Session.Transport.of({
        join: () => Effect.never
      })))
      const story = yield* Effect.provide(Story.run(TopView), waiting)
      yield* story.tick(3)
      expect((yield* story.view(Top))?.links.get("sim")?.status).toBe("connecting")
      expect(yield* story.model(Sim)).toBeUndefined()
    }))))

  it("lets a view read the children its own logic always selects from its very first commit", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const seen: number[] = []
      const Score = Scene.local({
        name: "Score", model: Schema.Struct({ points: Schema.Int }), shares: ({ model }) => model.points
      })
      const ScoreLogic = Score.logic({ init: ({ random }) => ({ points: Math.floor(random() * 1000) }) })
      const Row = Scene.local({ name: "Row", key: Schema.String })
      const RowView = Browser.scene(Row.logic({ uses: [Score] })).make({ view: h => h.p.children(String(h.get(Score))) })
      const Sheet = Scene.local({ name: "Sheet" })
      const SheetLogic = Sheet.logic({ uses: [Score], children: () => ({ score: Scene.child(ScoreLogic) }) })
      const SheetView = Browser.scene(SheetLogic).make({
        view: h => {
          // What a view places may follow from what it read, so a child that reads as missing mounts the wrong scene.
          const points = h.get(Score)
          seen.push(points)
          return h.div.children(h.place(RowView, { key: `at-${points}` }))
        }
      })
      const Hall = Scene.local({ name: "Hall", model: Schema.Struct({ open: Schema.Boolean }), messages: [Toggle] })
      const HallLogic = Hall.logic({
        init: () => ({ open: false }),
        children: ({ model }) => ({ sheet: model.open && Scene.child(SheetLogic) }),
        update: { Toggle: $ => $.evolve({ open: open => !open }) }
      })
      const story = yield* Story.run(Browser.scene(HallLogic).make({ view: h => h.div.children(h.children.sheet(SheetView)) }))
      yield* story.send(Hall, new Toggle())
      yield* story.tick(3)
      const { points } = (yield* story.model(Score))!
      expect(new Set(seen)).toEqual(new Set([points]))
      expect(story.state.nodes.filter(node => node.path.includes("Row")).map(node => node.key)).toEqual([`at-${points}`])
    }))))
})
