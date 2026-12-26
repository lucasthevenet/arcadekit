/**
 * The page of Parcel Pier: a boat, a store in this browser and the parcel it holds.
 *
 * Each crossing is a session of its own. The store answers in its own time, so the pier forks what it asks of it.
 */
import { Context, Effect, Fiber, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Outbox, IndexedDB } from "arcadekit/outbox"
import { crossing, CrossingGame, Finished, harbor, length } from "./outbox.ts"

/** Where this browser keeps the parcels, and what the page says about that. */
class Depot extends Context.Service<Depot, ReturnType<typeof harbor> & {
  readonly storage: string
  readonly hint: string
}>()("pier/Depot") {}

const depot = Layer.effect(Depot, IndexedDB.make("arcadekit-parcel-pier").pipe(
  Effect.map(store => ({
    ...harbor(store), storage: "IndexedDB",
    hint: "Sail once, then lose the reply. Reload and deliver again. The harbor issues one stamp per crossing."
  })),
  Effect.catch(() => Effect.succeed({
    ...harbor(Outbox.memory()), storage: "Temporary memory",
    hint: "Browser storage is unavailable. You can try a lost reply and retry during this visit."
  }))
))

/** What the store holds about the crossing: its parcel, and whether the harbor stamped it. */
interface Stored {
  readonly parcel: { readonly status: "pending" | "leased" | "delivered" | "dead"; readonly attempts: number } | null
  readonly stamped: boolean
}

/** One boat on its way. It stays at the far pier until the next one sails. */
class Voyage extends Node.Service<Voyage>()("Voyage", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Crossing", Session.local(CrossingGame))
    return {
      distance: Effect.map(match.read(boat => boat.distance), Option.getOrElse(() => 0)), arrived: match.heard(Finished)
    }
  })
}) {}

class Pier extends Node.Service<Pier>()("Pier", {
  make: Effect.fnUntraced(function*() {
    const { queue, ledger } = yield* Depot
    /** Null until the store was read once. */
    const stored = yield* Node.state<Stored | null>(null)
    const said = yield* Node.state("")
    /** No button may start anything: the boat is out, the store is working, or it has failed. */
    const busy = yield* Node.state(true)

    /** Do some work on the store, then show what it holds now. A failure leaves the pier closed. */
    const work = <E>(effect: Effect.Effect<string, E>) => Effect.andThen(busy.set(true), Node.fork(Effect.gen(function*() {
      const result = yield* effect
      const row = yield* queue.read(crossing), stamp = yield* ledger.read(crossing)
      yield* stored.set({ parcel: row ? { status: row.status, attempts: row.attempts } : null, stamped: stamp !== undefined })
      yield* said.set(result)
      yield* busy.set(false)
    }).pipe(Effect.catch(error => Effect.andThen(
      said.set("Unable to save this delivery."), Effect.sync(() => console.error(error))
    )))))

    // The policy writes the parcel outside the tick, so wait until the store has it.
    const landed = work(Effect.gen(function*() {
      const before = yield* stored.get
      yield* queue.awaitStored(crossing).pipe(Effect.timeout("3 seconds"))
      return before?.parcel ? "This crossing already has a result." : "Crossing saved. The parcel is ready."
    }))
    const voyages = yield* Node.group("Voyages", Voyage, ({ arrived }) => Node.connect(arrived, () => landed))

    const sail = Effect.gen(function*() {
      yield* busy.set(true)
      yield* said.set("Crossing the harbor…")
      yield* voyages.free()
      yield* voyages.spawn()
    })
    const deliver = (lose: boolean) => work(Effect.gen(function*() {
      if ((yield* stored.get)?.parcel?.status === "dead") yield* queue.redrive(crossing)
      const outcome = yield* queue.deliver(entry => Effect.gen(function*() {
        yield* ledger.commit(entry)
        if (lose) return yield* Effect.fail("Lost reply")
      }))
      return outcome._tag === "Retry" ? "The stamp arrived, but the reply was lost."
        : outcome._tag === "Idle" ? "Retry in a moment." : "Delivery confirmed."
    }))
    const distance = Effect.gen(function*() {
      const [voyage] = yield* voyages.all
      return voyage ? yield* voyage.distance : (yield* stored.get)?.parcel ? length : 0
    })

    yield* work(Effect.succeed(""))
    return { stored: stored.get, said: said.get, busy: busy.get, distance, sail, deliver }
  })
}) {}

/** The boat moves. The rest of the harbor is art the page defines once. */
const PierView = Browser.node(Pier, Effect.fnUntraced(function*(h, pier) {
  const { storage, hint } = yield* Depot
  const stored = yield* pier.stored, busy = yield* pier.busy, distance = yield* pier.distance
  const parcel = stored?.parcel, stamped = stored?.stamped === true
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
      h.button.attr("id", "sail").disabled(busy).on("click", pier.sail).children(parcel ? "Sail again" : "Sail"),
      h.button.attr("id", "lose").disabled(busy || parcel?.status !== "pending" || stamped)
        .on("click", pier.deliver(true)).children("Lose reply"),
      h.button.attr("id", "retry").disabled(busy || !parcel || parcel.status === "delivered")
        .on("click", pier.deliver(false)).children(parcel?.status === "dead" ? "Redrive" : "Deliver")
    ),
    h.div.attr("role", "status").children(yield* pier.said),
    h.p(hint)
  )
}))

const play = Effect.gen(function*() {
  const { record } = yield* Depot
  return yield* Browser.run(PierView, document.getElementById("ui")!, { policies: [record], swallow: [] })
}).pipe(Effect.provide([depot, Layer.provide(Input.layerBindings({ key: "outbox" }), KeyValueStore.layerMemory)]))

const fiber = Effect.runFork(Effect.scoped(play))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
