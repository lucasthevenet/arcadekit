/** A session that runs for hours must hold no more than one that just started. */
import { Effect, Schema, SchemaGetter } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Tick_ extends Message.make("Tick_", {}) {}

const Pad = Input.actions("Memory", { Go: Input.button([Input.key("KeyG")]) })

const Counter = Scene.simulation({
  name: "Counter", model: Schema.Struct({ n: Schema.Int }), emits: [Tick_], input: { Go: Pad.Go }
})
const CounterLogic = Counter.logic({
  init: () => ({ n: 0 }),
  step: $ => $.evolve({ n: n => n + 1 }).emit(new Tick_())
})

describe("bounded memory", () => {
  it("keeps only the retained window of confirmed input and fingerprints", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const session = yield* Session.run(Session.local(CounterLogic), { role: "authority", retain: 4, checkpointInterval: 1 })
      for (let i = 0; i < 40; i++) yield* session.tick({})
      const { line } = session
      expect(line.confirmed.tick).toBe(40)
      expect(line.confirmedInputs.length).toBe(4)
      // The newest ticks answer; the oldest have been forgotten, and asking for one is not an error.
      expect(line.inputAt(40)).toBeDefined()
      expect(line.inputAt(37)).toBeDefined()
      expect(line.inputAt(36)).toBeUndefined()
      expect(line.inputAt(1)).toBeUndefined()
      expect(line.fingerprint(40)).toBeDefined()
      expect(line.fingerprint(1)).toBeUndefined()
      // An unknown tick is not an answer, so a peer that is far behind cannot force a desync.
      expect(() => line.verify(1, "nonsense")).not.toThrow()
      expect(() => line.verify(40, "nonsense")).toThrow()
    }))))

  it("fingerprints no session that has no peer, because one costs a whole checkpoint", () =>
    Effect.runPromise(Effect.gen(function*() {
      let saved = 0
      const Weighty = Scene.simulation({
        name: "Weighty",
        model: Schema.Int.pipe(Schema.decodeTo(Schema.Int, {
          decode: SchemaGetter.passthrough(),
          encode: SchemaGetter.transform(n => { saved++; return n })
        }))
      })
      const child = Session.local(Weighty.logic({ init: () => 0 }))
      const count = (options: { readonly role?: "authority" }) => Effect.gen(function*() {
        const session = yield* Session.run(child, options)
        const before = saved
        for (let i = 0; i < 120; i++) yield* session.tick({})
        return saved - before
      })
      expect(yield* count({})).toBe(0)
      expect(yield* count({ role: "authority" })).toBeGreaterThan(0)
    })))

  it("hands each confirmed fact to the tree exactly once and keeps none after", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const session = yield* Session.run(Session.local(CounterLogic), {})
      yield* session.tick({})
      yield* session.tick({})
      expect(session.heard.length).toBe(2)
      expect(session.drain().length).toBe(2)
      expect(session.heard.length).toBe(0)
      expect(session.drain().length).toBe(0)
      yield* session.tick({})
      expect(session.drain().length).toBe(1)
    }))))

  it("delivers each confirmed event of a session to the tree above it exactly once", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Log = Scene.local({ name: "Log", model: Schema.Struct({ heard: Schema.Int }) })
      const LogLogic = Log.logic({
        uses: [Scene.optional(Counter)],
        init: () => ({ heard: 0 }),
        on: { Counter: { Tick_: $ => $.evolve({ heard: n => n + 1 }) } }
      })
      const Shell = Scene.local({ name: "Shell" })
      const ShellLogic = Shell.logic({
        children: () => ({ counter: Session.local(CounterLogic), log: Scene.child(LogLogic) })
      })
      const LogView = Browser.scene(LogLogic).make({ view: (h, model) => h.p.children(String(model.heard)) })
      const view = Browser.scene(ShellLogic).make({
        view: h => h.div.children(h.children.log(LogView))
      })
      const story = yield* Story.run(view, { actions: [Pad] })
      yield* story.tick(120)
      expect(yield* story.model(Counter)).toEqual({ n: 120 })
      // One `Tick_` a tick. A fact handed out twice, or never dropped, would not give exactly 120.
      expect(yield* story.model(Log)).toEqual({ heard: 120 })
    }))))
})
