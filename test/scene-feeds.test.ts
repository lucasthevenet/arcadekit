/** Command tickets and long-lived feeds in a local scene: their schedules, and what unmounting stops. */
import { Deferred, Effect, Layer, Queue, Schema, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Command } from "arcadekit/commands"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Tune extends Message.make("Tune", { route: Schema.String }) {}
class Report extends Message.make("Report", { weather: Schema.String }) {}
class Pulse extends Message.make("Pulse") {}
class Listen extends Message.make("Listen", { on: Schema.Boolean }) {}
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
        accepts: [Tune, Report]
      })
      const RadioLogic = Radio.logic({
        init: () => ({ weather: "" }),
        on: {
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
      const Panel = Scene.local({ name: "Panel", accepts: [Tune] })
      const PanelLogic = Panel.logic({
        on: { Tune: $ => $.run(Command.make("hold", Effect.andThen(held, Effect.never))) }
      })
      const Frame_ = Scene.local({ name: "Frame", model: Schema.Struct({ open: Schema.Boolean }), accepts: [Toggle] })
      const FrameLogic = Frame_.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ panel: model.open && Scene.child(PanelLogic) }),
        on: { Toggle: $ => $.evolve({ open: open => !open }) }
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
        accepts: [Pulse, Listen]
      })
      const RadioLogic = Radio.logic({
        init: () => ({ pulse: 0, on: false }),
        on: {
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
      const Beat = Scene.local({ name: "Beat", model: Schema.Struct({ pulse: Schema.Int }), accepts: [Pulse] })
      const BeatLogic = Beat.logic({
        init: () => ({ pulse: 0 }),
        on: { Pulse: $ => $.evolve({ pulse: n => n + 1 }) },
        // Watching every tick is the plain way to hold a feed for a scene's whole life.
        step: $ => $.watch("beat", ticking)
      })
      const Shell_ = Scene.local({ name: "Shell", model: Schema.Struct({ open: Schema.Boolean }), accepts: [Toggle] })
      const ShellLogic = Shell_.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ beat: model.open && Scene.child(BeatLogic) }),
        on: { Toggle: $ => $.evolve({ open: open => !open }) }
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

  /** A message that says which stream it came from, so a case can tell an old feed from the one that replaced it. */
  class Heard extends Message.make("Heard", { from: Schema.String }) {}
  const Log = Schema.Struct({ heard: Schema.Array(Schema.String) })
  const saying = (from: string, beats: Queue.Dequeue<void>) =>
    Stream.map(Stream.fromQueue(beats), () => new Heard({ from }))

  it("hears nothing more from a feed it stopped, though more was already waiting", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const old = yield* Queue.make<void>(), other = yield* Queue.make<void>()
      const Listener = Scene.local({ name: "Listener", model: Log, accepts: [Heard, Listen] })
      const ListenerLogic = Listener.logic({
        init: () => ({ heard: [] }),
        on: {
          Listen: $ => $.watch("line", saying("old", old)).watch("other", saying("other", other)),
          // The first word is enough: this feed is replaced under its own key, and the other one goes on.
          Heard: ($, { from }) => {
            const next = $.evolve({ heard: heard => [...heard, from] })
            return from === "old" ? next.unwatch("line").watch("line", saying("new", old)) : next
          }
        }
      })
      const story = yield* Story.run(Browser.scene(ListenerLogic).make({ view: h => h.p.children("line") }))
      yield* story.send(Listener, new Listen({ on: true }))
      yield* story.tick(2)

      // Three words of one feed and one of another are waiting when the next tick starts.
      yield* Queue.offerAll(old, [undefined, undefined, undefined])
      yield* Queue.offer(other, undefined)
      yield* Effect.sleep("10 millis")
      yield* story.tick(3)
      expect((yield* story.model(Listener))?.heard).toEqual(["old", "other"])

      // The feed that took its place under the same key is heard.
      yield* Queue.offer(old, undefined)
      yield* Effect.sleep("10 millis")
      yield* story.tick(2)
      expect((yield* story.model(Listener))?.heard).toEqual(["old", "other", "new"])
    }))))

  it("hears nothing from a feed that speaks while the tick that stopped it is closing a link", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const line = yield* Queue.make<void>(), bell = yield* Queue.make<void>()
      let left = 0
      const Track = Scene.simulation({ name: "Track" })
      const Reins = Input.actions("Reins", { Leave: Input.button([Input.key("KeyL")]) })
      const Rider = Scene.local({
        name: "Rider", model: Schema.Struct({ riding: Schema.Boolean, ...Log.fields }), accepts: [Heard], input: Reins
      })
      const RiderLogic = Rider.logic({
        init: () => ({ riding: true, heard: [] }),
        children: ({ model }) => ({ track: model.riding && Session.online(Track.logic({}), { room: "track" }) }),
        on: {
          Heard: ($, { from }) => $.evolve({ heard: heard => [...heard, from] }),
          Leave: $ => $.evolve({ riding: false }).unwatch("line")
        },
        step: $ => $.model.riding ? $.watch("line", saying("line", line)).watch("bell", saying("bell", bell)) : $
      })
      // Leaving the room takes a while, and both feeds hear about it first.
      const transport = Layer.succeed(Session.Transport)(Session.Transport.of({
        join: () => Effect.andThen(
          Effect.addFinalizer(() => Effect.gen(function*() {
            yield* Queue.offer(line, undefined)
            yield* Queue.offer(bell, undefined)
            yield* Effect.sleep("10 millis")
            left++
          })),
          Effect.never
        )
      }))
      yield* Effect.gen(function*() {
        const story = yield* Story.run(
          Browser.scene(RiderLogic).make({ view: h => h.p.children("rider") }), { actions: [Reins], seats: 2 }
        )
        yield* story.tick(2)
        yield* Queue.offer(line, undefined)
        yield* Effect.sleep("10 millis")
        yield* story.tick()
        expect((yield* story.model(Rider))?.heard).toEqual(["line"])

        // The other seat leaves, so the feed it stops is not one of its own.
        yield* story.press(1, Reins.Leave)
        yield* story.tick(2)
        expect(left).toBe(1)
        expect(yield* story.model(Rider)).toEqual({ riding: false, heard: ["line", "bell"] })
      }).pipe(Effect.provide(transport))
    }))))
})
