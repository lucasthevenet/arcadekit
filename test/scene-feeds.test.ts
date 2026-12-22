/** Command tickets and long-lived feeds in a local scene: their schedules, and what unmounting stops. */
import { Deferred, Effect, Queue, Schema, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { Message, Scene } from "arcadekit"
import { Command } from "arcadekit/commands"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Tune extends Message.make("Tune", { input: { route: Schema.String } }) {}
class Report extends Message.make("Report", { input: { weather: Schema.String } }) {}
class Pulse extends Message.make("Pulse") {}
class Listen extends Message.make("Listen", { input: { on: Schema.Boolean } }) {}
class Toggle extends Message.make("Toggle") {}

describe("a command ticket in a local scene", () => {
  it("keeps one lane per key, so a newer ticket replaces the answer of an older one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const gates = new Map<string, Deferred.Deferred<string>>()
      const gate = (route: string) => {
        const found = gates.get(route)
        if (found) return Effect.succeed(found)
        return Effect.tap(Deferred.make<string>(), made => Effect.sync(() => gates.set(route, made)))
      }
      const Radio = Scene.local({
        name: "Radio",
        model: Schema.Struct({ weather: Schema.String }),
        messages: [Tune, Report]
      })
      const RadioLogic = Radio.logic({
        init: () => ({ weather: "" }),
        update: {
          Tune: ($, { route }) => $.evolve({ weather: "Tuning…" }).run(
            Command.make("forecast", Effect.flatMap(gate(route), Deferred.await)).pipe(
              Command.latest("route"),
              Command.map(weather => new Report({ weather }))
            )
          ),
          Report: ($, { weather }) => $.evolve({ weather })
        }
      })
      const story = yield* Story.run(Browser.scene(RadioLogic).make({ view: (h, m) => h.p.children(m.weather) }))

      yield* story.send(Radio, new Tune({ route: "Marsh" }))
      yield* story.tick()
      yield* story.send(Radio, new Tune({ route: "Ridge" }))
      yield* story.tick()
      // The Marsh answer belongs to a lane that Ridge replaced, so nothing of it reaches the scene.
      yield* Deferred.succeed((yield* gate("Marsh")), "Fog")
      yield* Deferred.succeed((yield* gate("Ridge")), "Clear")
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect(yield* story.model(Radio)).toEqual({ weather: "Clear" })
    }))))

  it("stops a pending ticket when the scene that started it unmounts", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      let live = 0
      const held = Effect.acquireRelease(Effect.sync(() => { live++ }), () => Effect.sync(() => { live-- }))
      const Panel = Scene.local({ name: "Panel", messages: [Tune] })
      const PanelLogic = Panel.logic({
        update: { Tune: $ => $.run(Command.make("hold", Effect.andThen(held, Effect.never))) }
      })
      const Frame_ = Scene.local({ name: "Frame", model: Schema.Struct({ open: Schema.Boolean }), messages: [Toggle] })
      const FrameLogic = Frame_.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ panel: model.open && Scene.child(PanelLogic) }),
        update: { Toggle: $ => $.evolve({ open: open => !open }) }
      })
      const PanelView = Browser.scene(PanelLogic).make({ view: h => h.p.children("panel") })
      const story = yield* Story.run(Browser.scene(FrameLogic).make({
        view: h => h.div.children(h.children.panel(PanelView))
      }))

      yield* story.send(Panel, new Tune({ route: "any" }))
      yield* story.tick(2)
      expect(live).toBe(1)
      yield* story.send(Frame_, new Toggle())
      yield* story.tick(2)
      expect(live).toBe(0)
    }))))
})

describe("a feed in a local scene", () => {
  it("delivers until the scene unwatches it", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const beats = yield* Queue.make<void>()
      const Radio = Scene.local({
        name: "Pulsar",
        model: Schema.Struct({ pulse: Schema.Int, on: Schema.Boolean }),
        messages: [Pulse, Listen]
      })
      const RadioLogic = Radio.logic({
        init: () => ({ pulse: 0, on: false }),
        update: {
          Pulse: $ => $.evolve({ pulse: n => n + 1 }),
          Listen: ($, { on }) => on
            ? $.evolve({ on }).watch("station", Stream.map(Stream.fromQueue(beats), () => new Pulse()))
            : $.evolve({ on }).unwatch("station")
        }
      })
      const story = yield* Story.run(Browser.scene(RadioLogic).make({ view: (h, m) => h.p.children(String(m.pulse)) }))

      yield* story.send(Radio, new Listen({ on: true }))
      yield* story.tick(2)
      yield* Queue.offer(beats, undefined)
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect((yield* story.model(Radio))?.pulse).toBe(1)

      yield* story.send(Radio, new Listen({ on: false }))
      yield* story.tick(2)
      yield* Queue.offer(beats, undefined)
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect((yield* story.model(Radio))?.pulse).toBe(1)
    }))))

  it("stops the feed when the scene unmounts, and the next life starts without one", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const beats = yield* Queue.make<void>()
      let ended = 0
      const ticking = Stream.ensuring(
        Stream.map(Stream.fromQueue(beats), () => new Pulse()),
        Effect.sync(() => { ended++ })
      )
      const Beat = Scene.local({ name: "Beat", model: Schema.Struct({ pulse: Schema.Int }), messages: [Pulse] })
      const BeatLogic = Beat.logic({
        init: () => ({ pulse: 0 }),
        update: { Pulse: $ => $.evolve({ pulse: n => n + 1 }) },
        // Watching every tick is the plain way to hold a feed for a scene's whole life.
        step: $ => $.watch("beat", ticking)
      })
      const Shell_ = Scene.local({ name: "Shell", model: Schema.Struct({ open: Schema.Boolean }), messages: [Toggle] })
      const ShellLogic = Shell_.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ beat: model.open && Scene.child(BeatLogic) }),
        update: { Toggle: $ => $.evolve({ open: open => !open }) }
      })
      const BeatView = Browser.scene(BeatLogic).make({ view: (h, m) => h.p.children(String(m.pulse)) })
      const story = yield* Story.run(Browser.scene(ShellLogic).make({
        view: h => h.div.children(h.children.beat(BeatView))
      }))

      yield* story.tick(2)
      yield* Queue.offer(beats, undefined)
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect((yield* story.model(Beat))?.pulse).toBe(1)

      yield* story.send(Shell_, new Toggle())
      yield* story.tick(2)
      expect(ended).toBe(1)

      // The next life is a new node, so it opens a feed of its own and counts from zero.
      yield* story.send(Shell_, new Toggle())
      yield* story.tick(2)
      yield* Queue.offer(beats, undefined)
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect((yield* story.model(Beat))?.pulse).toBe(1)
    }))))
})
