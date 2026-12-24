/** The local host: what an effect may outlive, and what a tree refuses to host. */
import { Context, Deferred, Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { shell } from "../packages/arcadekit/src/internal/kernel/local.js"
import type { AnyScreen } from "../packages/arcadekit/src/internal/kernel/screen.js"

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

  it("shows a node deep inside a session at the tick, the last model and the input of that session", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Pad = Input.actions("Deep", { Hold: Input.button() })
      const Count = Schema.Struct({ n: Schema.Int })
      const Leaf = Scene.simulation({ name: "Leaf", model: Count, input: { Hold: Pad.Hold } })
      const LeafLogic = Leaf.logic({ init: () => ({ n: 0 }), step: $ => $.evolve({ n: n => n + 1 }) })
      const Mid = Scene.simulation({ name: "Mid", model: Count, input: { Hold: Pad.Hold } })
      const MidLogic = Mid.logic({
        init: () => ({ n: 0 }), step: $ => $.evolve({ n: n => n + 1 }), children: () => ({ leaf: Scene.child(LeafLogic) })
      })
      const Root = Scene.simulation({ name: "Root", model: Count, input: { Hold: Pad.Hold } })
      const RootLogic = Root.logic({
        init: () => ({ n: 0 }), step: $ => $.evolve({ n: n => n + 1 }), children: () => ({ mid: Scene.child(MidLogic) })
      })
      // The session opens five ticks after the page, so the two clocks can be told apart.
      const Page = Scene.local({ name: "Page", model: Count })
      const PageLogic = Page.logic({
        init: () => ({ n: 0 }),
        step: $ => $.evolve({ n: n => n + 1 }),
        children: ({ model }) => ({ root: model.n >= 5 && Session.local(RootLogic) })
      })
      const LeafView = Browser.scene(LeafLogic).make({ view: (h, model) => h.p.children(String(model.n)) })
      const MidView = Browser.scene(MidLogic).make({ view: h => h.div.children(h.children.leaf(LeafView)) })
      const RootView = Browser.scene(RootLogic).make({ view: h => h.div.children(h.children.mid(MidView)) })
      const PageView = Browser.scene(PageLogic).make({ view: h => h.div.children(h.children.root(RootView)) })

      const tree = shell(PageView as unknown as AnyScreen, Context.empty())
      const held = { "0": { actions: { [Pad.Hold.id]: { held: true, pressed: false } }, groups: [], messages: [] } }
      for (let at = 0; at < 12; at++) yield* tree.tick(held)
      const all = tree.snapshots()
      const seen = (path: string) => {
        const { tick, model, previous, input, remote } = all.get(path)!
        return { tick, model, previous, input, at: remote?.at }
      }
      expect(all.get("Page")!.tick).toBe(12)
      const session = { tick: 7, model: { n: 7 }, previous: { n: 6 }, input: { [Pad.Hold.id]: 1 }, at: "Page/Root" }
      expect(seen("Page/Root")).toEqual(session)
      expect(seen("Page/Root/Mid")).toEqual(session)
      expect(seen("Page/Root/Mid/Leaf")).toEqual(session)
    }))))

  it("hands a session the choices that only a scene deep inside it lists", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Pad = Input.actions("Deep", { Trim: Input.choice({ by: Schema.Int }) })
      const Leaf = Scene.simulation({ name: "Leaf", model: Schema.Struct({ trim: Schema.Int }), input: { Trim: Pad.Trim } })
      const LeafLogic = Leaf.logic({
        init: () => ({ trim: 0 }), on: { Trim: ($, { by }) => $.evolve({ trim: n => n + by }) }
      })
      const Mid = Scene.simulation({ name: "Mid" })
      const MidLogic = Mid.logic({ children: () => ({ leaf: Scene.child(LeafLogic) }) })
      const Root = Scene.simulation({ name: "Root" })
      const RootLogic = Root.logic({ children: () => ({ mid: Scene.child(MidLogic) }) })
      const Page = Scene.local({ name: "Page" })
      const PageLogic = Page.logic({ children: () => ({ root: Session.local(RootLogic) }) })
      const story = yield* Story.run(Browser.scene(PageLogic).make({ view: h => h.div.children("page") }))
      yield* story.click(Leaf, Pad.Trim({ by: 2 }))
      yield* story.tick()
      expect(yield* story.model(Leaf)).toEqual({ trim: 2 })
    }))))
})
