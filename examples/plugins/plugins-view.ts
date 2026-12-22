import { Cause, Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { builds, Kite, Weather } from "./plugins.ts"

class Pack extends Message.make("Pack") {}
class Keep extends Message.make("Keep") {}
class Restore extends Message.make("Restore") {}

/** The machine the festival runs on: the build it selected, the save it holds, and which flight is in the air. */
export const Field = Scene.local({
  name: "Field",
  model: Schema.Struct({
    kite: Schema.Boolean,
    saved: Schema.NullOr(Schema.String),
    resume: Schema.NullOr(Schema.String),
    flight: Schema.Int
  }),
  messages: [Pack, Keep, Restore]
})

export const FieldLogic = Field.logic({
  init: () => ({ kite: true, saved: null, resume: null, flight: 0 }),
  children: ({ model }) => ({
    // A different key is a different festival, so restoring starts the build again from the save it was given.
    festival: Session.local(model.kite ? builds.full : builds.bare, {
      key: model.flight,
      props: { strength: 1 },
      ...(model.resume !== null && { resume: model.resume })
    })
  }),
  update: {
    Pack: $ => $.evolve({ kite: flying => !flying, resume: null, flight: n => n + 1 }),
    Keep: $ => $.evolve({ saved: $.checkpoint("festival") ?? null }),
    Restore: $ => $.evolve({ resume: $.model.saved, flight: n => n + 1 })
  }
})

const flowers = Array.from({ length: 180 }, (_, i) => ({
  cx: String((i * 2437) % 820),
  cy: String(309 + (i * 173) % 79),
  r: String(i % 4 + 1),
  fill: i % 3 ? "#ed7252" : "#ffe09b"
}))

/** A view of the festival reads the scenes the festival selected, kite or no kite. */
export const FestivalView = Screen.scene(builds.full).make({
  view(h) {
    const wind = h.get(Weather)
    const height = h.get(Kite)
    const x = 536 + wind * 16
    return h.svg.attrs({ viewBox: "0 0 820 380", "aria-label": "Kite flying above a field of poppies" }).children(
      h.rect.attrs({ width: "820", height: "380", fill: "#6cc2d2" }),
      h.circle.attrs({ cx: "150", cy: "90", r: "48", fill: "#fff0bc" }),
      h.path.attrs({ d: "M0 250Q200 160 480 300Q620 210 820 250V380H0Z", fill: "#7caa72" }),
      h.path.attrs({ d: "M0 335Q284 240 820 285V380H0Z", fill: "#367c5d" }),
      ...flowers.map((dot, i) => h.circle.key(String(i)).attrs(dot)),
      ...(height === undefined ? [] : [
        h.path.attrs({
          id: "line",
          fill: "none",
          stroke: "#3f3f34",
          "stroke-width": "1.5",
          d: `M280 380 Q300 315 ${x} ${height}`
        }),
        h.g.attrs({ id: "kite", transform: `translate(${x} ${height}) rotate(${(x - 510) * .32})` }).children(
          h.path.attrs({ d: "M0 72Q24 95 7 117T25 160", fill: "none", stroke: "#c04637", "stroke-width": "3" }),
          h.path.attrs({ d: "M0-51L-50-6L0 74L50-6Z", fill: "#fff6cf" }),
          h.path.attrs({ d: "M0-51L-50-6H0ZM0-6H50L0 74Z", fill: "#ec5344" }),
          h.path.attrs({ d: "M0-51V74M-50-6H50", stroke: "#854632", "stroke-width": "2" })
        )
      ])
    )
  }
})

export const FieldView = Screen.scene(FieldLogic).make({
  view(h, model) {
    const link = h.links.festival
    const refused = link?.status === "rejected"
    return h.div(
      h.children.festival(FestivalView),
      h.output.attr("id", "state").children(
        (model.kite ? "Weather → Kite" : "Weather") + " · flight " + model.flight + " · " + (link?.status ?? "none")
      ),
      h.nav(
        h.button.attrs({ id: "wind", type: "button" }).on("click", new Pack())
          .children(model.kite ? "Pack the kite away" : "Fly a kite"),
        h.button.attrs({ id: "save", type: "button" }).on("click", new Keep()).children("Save"),
        h.button.attrs({ id: "load", type: "button" }).disabled(model.saved === null)
          .on("click", new Restore()).children("Restore")
      ),
      h.div.attr("role", "status").children(
        refused
          ? "This save has a kite this build does not: " + (link?.reason ?? "refused")
          : model.resume !== null
          ? "Restored a saved flight"
          : model.saved !== null
          ? "Saved a flight"
          : "Weather → Kite"
      )
    )
  }
})

const panel = document.getElementById("ui")!

const play = Screen.run(FieldView, panel, {}).pipe(
  Effect.scoped,
  Effect.provide(Layer.provide(Actions.layerBindings({ key: "plugins" }), KeyValueStore.layerMemory))
)

const run = Effect.runFork(play.pipe(Effect.catchCause(cause =>
  Effect.sync(() => {
    if (Cause.hasInterruptsOnly(cause)) return
    panel.textContent = "Unable to start the festival"
    console.error(cause)
  })
)))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
