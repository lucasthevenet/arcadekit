import { Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Outbox, IndexedDB } from "arcadekit/outbox"
import { Crossing, crossing, CrossingLogic, harbor, length } from "./outbox.ts"

/** What the store holds about the crossing: its parcel, and whether the harbor stamped it. */
const Stored = Schema.Struct({
  parcel: Schema.NullOr(Schema.Struct({
    status: Schema.Literals(["pending", "leased", "delivered", "dead"]), attempts: Schema.Int
  })),
  stamped: Schema.Boolean
})
class Look extends Message.make("Look") {}
class Sail extends Message.make("Sail") {}
class Deliver extends Message.make("Deliver", { input: { lose: Schema.Boolean } }) {}
class Report extends Message.make("Report", { input: { stored: Stored, said: Schema.String } }) {}
class Failed extends Message.make("Failed") {}

const Pier = Scene.local({
  name: "Pier",
  model: Schema.Struct({
    /** Counts crossings, since each one is a session of its own. */
    run: Schema.Int, sailing: Schema.Boolean,
    /** No button may start anything: the boat is out, the store is working, or it has failed. */
    busy: Schema.Boolean,
    /** Null until the store was read once. */
    stored: Schema.NullOr(Stored), said: Schema.String
  }),
  messages: [Look, Sail, Deliver, Report, Failed]
})

const play = Effect.gen(function*() {
  const { store, storage, hint } = yield* IndexedDB.make("arcadekit-parcel-pier").pipe(
    Effect.map(store => ({
      store: store as Outbox.Store, storage: "IndexedDB",
      hint: "Sail once, then lose the reply. Reload and deliver again. The harbor issues one stamp per crossing."
    })),
    Effect.catch(() => Effect.succeed({
      store: Outbox.memory(), storage: "Temporary memory",
      hint: "Browser storage is unavailable. You can try a lost reply and retry during this visit."
    }))
  )
  const { queue, ledger, record } = harbor(store)

  /** Do some work on the store, then report what it holds now. A failure leaves the pier closed. */
  const report = <E, R>(work: Effect.Effect<string, E, R>) => Effect.gen(function*() {
    const said = yield* work
    const row = yield* queue.read(crossing)
    const stamp = yield* ledger.read(crossing)
    return new Report({
      said, stored: { parcel: row ? { status: row.status, attempts: row.attempts } : null, stamped: stamp !== undefined }
    })
  }).pipe(Effect.catch(error => Effect.sync(() => {
    console.error(error)
    return new Failed()
  })))

  const deliver = (lose: boolean, dead: boolean) => Effect.gen(function*() {
    if (dead) yield* queue.redrive(crossing)
    const outcome = yield* queue.deliver(entry => Effect.gen(function*() {
      yield* ledger.commit(entry)
      if (lose) return yield* Effect.fail("Lost reply")
    }))
    return outcome._tag === "Retry" ? "The stamp arrived, but the reply was lost."
      : outcome._tag === "Idle" ? "Retry in a moment." : "Delivery confirmed."
  })

  const PierLogic = Pier.logic({
    uses: [Scene.optional(Crossing)],
    children: ({ model }) => ({
      crossing: model.sailing ? Session.local(CrossingLogic, { key: String(model.run) }) : null
    }),
    init: $ => {
      $.after("open", 1, new Look())
      return { run: 0, sailing: false, busy: true, stored: null, said: "" }
    },
    on: {
      Crossing: {
        // The policy writes the parcel outside the tick, so wait until the store has it.
        Finished: $ => $.run(report(queue.awaitStored(crossing).pipe(
          Effect.timeout("3 seconds"),
          Effect.as($.model.stored?.parcel ? "This crossing already has a result." : "Crossing saved. The parcel is ready.")
        )))
      }
    },
    update: {
      Look: $ => $.run(report(Effect.succeed(""))),
      Sail: $ => $.evolve({ run: n => n + 1, sailing: true, busy: true, said: "Crossing the harbor…" }),
      Deliver: ($, { lose }) =>
        $.evolve({ busy: true }).run(report(deliver(lose, $.model.stored?.parcel?.status === "dead"))),
      Report: ($, { stored, said }) => $.evolve({ stored, said, busy: false, sailing: false }),
      Failed: $ => $.evolve({ said: "Unable to save this delivery." })
    }
  })

  /** The boat moves. The rest of the harbor is art the page defines once. */
  const PierView = Browser.scene(PierLogic).make({
    view(h, { sailing, busy, stored, said }) {
      const parcel = stored?.parcel, stamped = stored?.stamped === true
      const distance = sailing ? h.get(Crossing)?.distance ?? 0 : parcel ? length : 0
      return h.div(
        h.header(h.h1("Parcel Pier"), h.output(storage)),
        h.svg.attrs({ viewBox: "0 0 820 310", "aria-label": "A mail boat crossing the harbor" }).children(
          h.use.attr("href", "#harbor"),
          h.g.attrs({
            id: "boat", transform: `translate(${80 + distance * 5.85} ${223 + Math.sin(distance * .3) * 4})`
          }).children(h.use.attr("href", "#mailboat"))
        ),
        h.aside(
          h.span.attr("id", "local").children(
            parcel ? `${parcel.status} · ${parcel.attempts} ${parcel.attempts === 1 ? "attempt" : "attempts"}`
              : stored && "Ready to sail"),
          h.span.attr("id", "award").children(stored && (stamped ? "1 stamp" : "0 stamps"))
        ),
        h.nav(
          h.button.attr("id", "sail").disabled(busy).on("click", new Sail()).children(parcel ? "Sail again" : "Sail"),
          h.button.attr("id", "lose").disabled(busy || parcel?.status !== "pending" || stamped)
            .on("click", new Deliver({ lose: true })).children("Lose reply"),
          h.button.attr("id", "retry").disabled(busy || !parcel || parcel.status === "delivered")
            .on("click", new Deliver({ lose: false })).children(parcel?.status === "dead" ? "Redrive" : "Deliver")
        ),
        h.div.attr("role", "status").children(said),
        h.p(hint)
      )
    }
  })

  return yield* Browser.run(PierView, document.getElementById("ui")!, { policies: [record], swallow: [] })
}).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "outbox" }), KeyValueStore.layerMemory)))

const fiber = Effect.runFork(Effect.scoped(play))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
