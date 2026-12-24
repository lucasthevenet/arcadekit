/** The local host: what an effect may outlive, and what a tree refuses to host. */
import { Deferred, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Load extends Message.make("Load") {}
class Loaded extends Message.make("Loaded", { name: Schema.String }) {}
class Toggle extends Message.make("Toggle") {}

describe("the local host", () => {
  it("delivers an effect's result to the life of the scene that started it, and to no later one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const gate = yield* Deferred.make<string>()
      const Card = Scene.local({ name: "Card", model: Schema.Struct({ name: Schema.String }), accepts: [Load, Loaded] })
      const CardLogic = Card.logic({
        init: () => ({ name: "none" }),
        on: {
          Load: $ => $.run(Effect.map(Deferred.await(gate), name => new Loaded({ name }))),
          Loaded: ($, { name }) => $.evolve({ name })
        }
      })
      const Table = Scene.local({ name: "Table", model: Schema.Struct({ open: Schema.Boolean }), accepts: [Toggle] })
      const TableLogic = Table.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ card: model.open && Scene.child(CardLogic) }),
        on: { Toggle: $ => $.evolve({ open: open => !open }) }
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

  it("refuses to send to a scene that is not there or to click in one, so a test cannot pass for nothing", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Bell = Input.actions("Bell", { Ring: Input.button() })
      const Door = Scene.local({ name: "Door", accepts: [Toggle], input: Bell })
      const Hall = Scene.local({ name: "Hall" })
      const story = yield* Story.run(Browser.scene(Hall.logic({})).make({ view: h => h.div.children("empty") }))
      expect(String(yield* Effect.exit(story.send(Door, new Toggle())))).toContain("No Door to send to")
      expect(String(yield* Effect.exit(story.click(Door, Bell.Ring)))).toContain("No Door to click in")
    }))))

  it("holds back a click while a scene captures what it raises, as it does a key", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Pad = Input.actions("Pad", { Boost: Input.button(), Trim: Input.choice({ by: Schema.Int }), Dismiss: Input.button() })
      const Boat = Scene.simulation({
        name: "Boat", model: Schema.Struct({ boosts: Schema.Int, trim: Schema.Int }),
        input: { Boost: Pad.Boost, Trim: Pad.Trim }
      })
      const BoatLogic = Boat.logic({
        init: () => ({ boosts: 0, trim: 0 }),
        on: { Boost: $ => $.evolve({ boosts: n => n + 1 }), Trim: ($, { by }) => $.evolve({ trim: n => n + by }) }
      })
      const Notice = Scene.local({ name: "Notice", captures: [Pad.Boost, Pad.Trim] })
      const Desk = Scene.local({ name: "Desk", model: Schema.Struct({ open: Schema.Boolean }), input: { Dismiss: Pad.Dismiss } })
      const DeskLogic = Desk.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ boat: Session.local(BoatLogic), notice: model.open && Scene.child(Notice.logic({})) }),
        on: { Dismiss: $ => $.evolve({ open: false }) }
      })
      const story = yield* Story.run(Browser.scene(DeskLogic).make({ view: h => h.div.children("harbor") }))
      const sail = Effect.gen(function*() {
        yield* story.click(Boat, Pad.Boost)
        yield* story.click(Boat, Pad.Trim({ by: 2 }))
        yield* story.tick()
        return yield* story.model(Boat)
      })
      expect(yield* sail).toEqual({ boosts: 0, trim: 0 })
      yield* story.click(Desk, Pad.Dismiss)
      yield* story.tick()
      expect(yield* sail).toEqual({ boosts: 1, trim: 2 })
    }))))

  it("raises one press for a button that is held, as a key does", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Pad = Input.actions("Pad", { Go: Input.button([Input.key("Space")]) })
      const Counter = Scene.local({
        name: "Counter", model: Schema.Struct({ presses: Schema.Int, held: Schema.Int }), input: Pad
      })
      const CounterLogic = Counter.logic({
        init: () => ({ presses: 0, held: 0 }),
        step: $ => $.input.Go ? $.evolve({ held: n => n + 1 }) : $,
        on: { Go: $ => $.evolve({ presses: n => n + 1 }) }
      })
      const story = yield* Story.run(
        Browser.scene(CounterLogic).make({ view: h => h.div.children("counter") }), { actions: [Pad], seats: 1 }
      )
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(5)
      expect(yield* story.model(Counter)).toEqual({ presses: 1, held: 5 })
      // Holding what is already held is no second press.
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(2)
      expect(yield* story.model(Counter)).toEqual({ presses: 1, held: 7 })
      yield* story.hold(0, Pad.Go, false)
      yield* story.tick()
      // Said twice before the tick that hears it, a press is still one press.
      yield* story.hold(0, Pad.Go, true)
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(3)
      expect(yield* story.model(Counter)).toEqual({ presses: 2, held: 10 })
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
      const Hall = Scene.local({ name: "Hall", model: Schema.Struct({ open: Schema.Boolean }), accepts: [Toggle] })
      const HallLogic = Hall.logic({
        init: () => ({ open: false }),
        children: ({ model }) => ({ sheet: model.open && Scene.child(SheetLogic) }),
        on: { Toggle: $ => $.evolve({ open: open => !open }) }
      })
      const story = yield* Story.run(Browser.scene(HallLogic).make({ view: h => h.div.children(h.children.sheet(SheetView)) }))
      yield* story.send(Hall, new Toggle())
      yield* story.tick(3)
      const { points } = (yield* story.model(Score))!
      expect(new Set(seen)).toEqual(new Set([points]))
      expect(story.state.nodes.filter(node => node.path.includes("Row")).map(node => node.key)).toEqual([`at-${points}`])
    }))))
})
