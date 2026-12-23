/** Policies of a session a local tree opened: they run on the authority and answer with `Message.authority`. */
import * as Context from "effect/Context"
import { Deferred, Effect, Layer, Ref, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Event, Message, Policy, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Crossed extends Event.make("Crossed", { lap: Schema.Int }) {}
class Stamp extends Message.authority("Stamp", { input: { note: Schema.String } }) {}

const Harbor = Scene.simulation({
  name: "Harbor",
  model: Schema.Struct({ lap: Schema.Int, stamp: Schema.String }),
  messages: [Stamp],
  events: [Crossed],
  shares: ({ model }) => model
})

const HarborLogic = Harbor.logic({
  init: () => ({ lap: 0, stamp: "" }),
  update: { Stamp: ($, { note }) => $.evolve({ stamp: note }) },
  // One crossing on tick 2, so a policy has exactly one confirmed event to answer.
  step: $ => $.tick === 2 ? $.evolve({ lap: 1 }).emit(new Crossed({ lap: 1 })) : $
})

const Dock = Scene.local({ name: "Dock" })
const DockLogic = Dock.logic({ children: () => ({ sea: Session.local(HarborLogic) }) })
const DockView = Browser.scene(DockLogic).make({ view: h => h.div.children("dock") })

/** A service the policy needs, so the test also proves the requirement reaches the host that runs the tree. */
class Ledger extends Context.Service<Ledger, {
  readonly laps: Ref.Ref<readonly number[]>
  readonly note: (lap: number) => Effect.Effect<string>
}>()("test/Ledger") {}

const ledgerLayer = Layer.effect(Ledger)(Effect.map(Ref.make<readonly number[]>([]), laps => Ledger.of({
  laps,
  note: lap => Effect.as(Ref.update(laps, seen => [...seen, lap]), "stamped")
})))

describe("a policy of a session a local tree opened", () => {
  it("runs on the confirmed event and submits its result into the simulation", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        const ledger = yield* Ledger
        const record = Policy.onConfirmed(Harbor, Crossed).make(({ event }) =>
          Effect.map(ledger.note(event.lap), note => [Policy.submit(Harbor, new Stamp({ note }))]))
        const story = yield* Story.run(DockView, { policies: [record] })

        yield* story.tick(4)
        expect(yield* Ref.get(ledger.laps)).toEqual([1])
        expect(yield* story.model(Harbor)).toEqual({ lap: 1, stamp: "stamped" })
      }),
      ledgerLayer
    ))))

  it("hears each confirmed event once, however long the tree runs", () =>
    Effect.runPromise(Effect.scoped(Effect.provide(
      Effect.gen(function*() {
        const ledger = yield* Ledger
        const record = Policy.onConfirmed(Harbor, Crossed).make(({ event }) =>
          Effect.as(ledger.note(event.lap), []))
        const story = yield* Story.run(DockView, { policies: [record] })

        yield* story.tick(12)
        expect(yield* Ref.get(ledger.laps)).toEqual([1])
      }),
      ledgerLayer
    ))))

  it("never holds up the game, and its answer lands whenever it is ready", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const reply = yield* Deferred.make<string>()
      const slow = Policy.onConfirmed(Harbor, Crossed).make(() =>
        Effect.map(Deferred.await(reply), note => [Policy.submit(Harbor, new Stamp({ note }))]))
      const story = yield* Story.run(DockView, { policies: [slow] })
      yield* story.tick(8)
      expect(yield* story.model(Harbor)).toEqual({ lap: 1, stamp: "" })
      yield* Deferred.succeed(reply, "late")
      yield* Effect.yieldNow
      yield* story.tick(2)
      expect(yield* story.model(Harbor)).toEqual({ lap: 1, stamp: "late" })
    }))))

  it("stops the match when it fails, and when it falls too far behind", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const failing = Policy.onConfirmed(Harbor, Crossed).make(() => Effect.fail("no ledger" as const))
      const broken = yield* Story.run(DockView, { policies: [failing] })
      yield* broken.tick(1)
      expect(yield* Effect.flip(broken.tick(1))).toBe("no ledger")
      expect(yield* Effect.flip(broken.tick(1))).toBe("no ledger")

      class Beat extends Event.make("Beat") {}
      const Drum = Scene.simulation({ name: "Drum", events: [Beat] })
      const stuck = Policy.onConfirmed(Drum, Beat).make(() => Effect.never)
      const session = yield* Session.run(
        Session.local(Drum.logic({ step: $ => $.emit(new Beat()) })), { policies: [stuck] })
      const home = yield* Effect.scope
      const beats = Effect.forEach(Array.from({ length: 200 }), () => session.tick({}, home), { discard: true })
      const error = yield* Effect.flip(beats)
      expect(error).toMatchObject({ _tag: "TickFailed", cause: { _tag: "PolicyBusy" } })
      // The tick it refused never ran, so the last commit is whole.
      expect(session.state.tick).toBe(error.tick - 1)
    }))))

  it("is interrupted when the game closes, and outlives the session it heard", () =>
    Effect.runPromise(Effect.gen(function*() {
      const log: string[] = []
      const Pier = Scene.local({ name: "Pier", model: Schema.Struct({ open: Schema.Boolean }) })
      const PierView = Browser.scene(Pier.logic({
        init: () => ({ open: true }),
        children: ({ model }) => ({ sea: model.open && Session.local(HarborLogic) }),
        step: $ => $.tick === 4 ? $.set({ open: false }) : $
      })).make({ view: h => h.div.children("pier") })
      const reply = yield* Deferred.make<void>()
      const slow = Policy.onConfirmed(Harbor, Crossed).make(() =>
        Deferred.await(reply).pipe(
          Effect.andThen(Effect.sync(() => { log.push("sent") })),
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Effect.sync(() => { log.push("interrupted") }))))
      yield* Effect.scoped(Effect.gen(function*() {
        const story = yield* Story.run(PierView, { policies: [slow] })
        yield* story.tick(6)
        expect(yield* story.model(Harbor)).toBeUndefined()
        yield* Deferred.succeed(reply, undefined)
        yield* Effect.yieldNow
        expect(log).toEqual(["sent"])
      }))
      expect(log).toEqual(["sent", "interrupted"])
    })))

  it("runs on the authority of an online match and on none of its clients", () =>
    Effect.runPromise(Effect.gen(function*() {
      const ran: string[] = []
      const record = (role: "authority" | "client") =>
        Policy.onConfirmed(Harbor, Crossed).make(() => Effect.sync(() => {
          ran.push(role)
          return []
        }))
      for (const role of ["authority", "client"] as const) {
        const session = yield* Session.run(Session.online(HarborLogic, { room: "sea", seats: 1 }), {
          role, authority: "0", policies: [record(role)]
        })
        for (let at = 1; at <= 4; at++) {
          yield* session.tick({ "0": Input.neutral })
          if (role === "client") yield* session.confirm(at)
        }
        expect(session.confirmed.tick).toBe(4)
      }
      // A client knows who the authority is. Knowing it must not make the client one.
      expect(ran).toEqual(["authority"])
    })))

  it("runs no policy when the tree was given none", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(DockView)
      yield* story.tick(4)
      expect(yield* story.model(Harbor)).toEqual({ lap: 1, stamp: "" })
    }))))
})
