import { Cause, Effect, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { builds, Festival, Kite } from "./plugins.ts"

/** The three buttons under the field. */
export const Desk = Input.actions("Desk", { Pack: Input.button(), Save: Input.button(), Restore: Input.button() })

/** One flight: a build of the festival, from the start or from a save. */
class Flight extends Node.Service<Flight>()("Flight", {
  make: Effect.fnUntraced(function*({ kite, resume }: { readonly kite: boolean; readonly resume: string | null }) {
    const match = yield* Session.add("Festival", Session.local(kite ? builds.full : builds.bare, {
      props: { strength: 1 }, ...(resume !== null && { resume })
    }))
    return { match, kite, resumed: resume !== null }
  })
}) {}

/** The machine the festival runs on: the save it holds, and which flight is in the air. */
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*() {
    const saved = yield* Node.state<string | null>(null)
    const count = yield* Node.state(0)
    const flights = yield* Node.group("Flights", Flight)
    yield* flights.spawn({ kite: true, resume: null })
    const flight = Effect.map(flights.all, ([now]) => now!)

    // Another build or another save is another festival, so the flight in the air ends.
    const fly = Effect.fnUntraced(function*(kite: boolean, resume: string | null) {
      yield* flights.free()
      yield* flights.spawn({ kite, resume })
      yield* count.update(n => n + 1)
    })
    yield* Node.connect(Node.pressed(Desk.Pack), () => Effect.flatMap(flight, ({ kite }) => fly(!kite, null)))
    yield* Node.connect(Node.pressed(Desk.Save), Effect.fnUntraced(function*() {
      const { match } = yield* flight
      yield* saved.set(Option.getOrNull(yield* match.checkpoint))
    }))
    yield* Node.connect(Node.pressed(Desk.Restore), Effect.fnUntraced(function*() {
      const { kite } = yield* flight
      yield* fly(kite, yield* saved.get)
    }))
    return { flight, count: count.get, saved: saved.get }
  })
}) {}

const flowers = Array.from({ length: 180 }, (_, i) => ({
  cx: String((i * 2437) % 820),
  cy: String(309 + (i * 173) % 79),
  r: String(i % 4 + 1),
  fill: i % 3 ? "#ed7252" : "#ffe09b"
}))

/** The kite draws itself, so the festival below needs no question about the build it is in. */
const KiteView = Browser.node(Kite, Effect.fnUntraced(function*(h, kite) {
  const { wind } = yield* Festival, height = yield* kite.height, x = 536 + (yield* wind) * 16
  return h.g.attrs({ id: "kite" }).children(
    h.path.attrs({ fill: "none", stroke: "#3f3f34", "stroke-width": "1.5", d: `M280 380 Q300 315 ${x} ${height}` }),
    h.g.attrs({ transform: `translate(${x} ${height}) rotate(${(x - 510) * .32})` }).children(
      h.path.attrs({ d: "M0 72Q24 95 7 117T25 160", fill: "none", stroke: "#c04637", "stroke-width": "3" }),
      h.path.attrs({ d: "M0-51L-50-6L0 74L50-6Z", fill: "#fff6cf" }),
      h.path.attrs({ d: "M0-51L-50-6H0ZM0-6H50L0 74Z", fill: "#ec5344" }),
      h.path.attrs({ d: "M0-51V74M-50-6H50", stroke: "#854632", "stroke-width": "2" })
    )
  )
}))

const FestivalView = Browser.node(Festival, h =>
  h.svg.attrs({ viewBox: "0 0 820 380", "aria-label": "Kite flying above a field of poppies" }).children(
    h.rect.attrs({ width: "820", height: "380", fill: "#6cc2d2" }),
    h.circle.attrs({ cx: "150", cy: "90", r: "48", fill: "#fff0bc" }),
    h.path.attrs({ d: "M0 250Q200 160 480 300Q620 210 820 250V380H0Z", fill: "#7caa72" }),
    h.path.attrs({ d: "M0 335Q284 240 820 285V380H0Z", fill: "#367c5d" }),
    ...flowers.map((dot, i) => h.circle.key(String(i)).attrs(dot)),
    ...h.nodes(KiteView)
  ))
const FlightView = Browser.node(Flight, (h, { match }) => h.session(match, FestivalView))

const FieldView = Browser.node(Field, Effect.fnUntraced(function*(h, field) {
  const { kite, match, resumed } = yield* field.flight, saved = yield* field.saved
  const { status, reason } = yield* match.link
  return h.div(
    ...h.nodes(FlightView),
    h.output.attr("id", "state").children(
      (kite ? "Weather → Kite" : "Weather") + " · flight " + (yield* field.count) + " · " + status
    ),
    h.nav(
      h.button.attrs({ id: "wind", type: "button" }).on("click", Desk.Pack)
        .children(kite ? "Pack the kite away" : "Fly a kite"),
      h.button.attrs({ id: "save", type: "button" }).on("click", Desk.Save).children("Save"),
      h.button.attrs({ id: "load", type: "button" }).disabled(saved === null)
        .on("click", Desk.Restore).children("Restore")
    ),
    h.div.attr("role", "status").children(
      status === "rejected" ? "This save has a kite this build does not: " + (reason ?? "refused")
        : resumed ? "Restored a saved flight"
        : saved !== null ? "Saved a flight"
        : "Weather → Kite"
    )
  )
}))

const panel = document.getElementById("ui")!

const play = Browser.run(FieldView, panel, {}).pipe(
  Effect.scoped,
  Effect.provide(Layer.provide(Input.layerBindings({ key: "plugins" }), KeyValueStore.layerMemory))
)

const run = Effect.runFork(play.pipe(Effect.catchCause(cause =>
  Effect.sync(() => {
    if (Cause.hasInterruptsOnly(cause)) return
    panel.textContent = "Unable to start the festival"
    console.error(cause)
  })
)))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
