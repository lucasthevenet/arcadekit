import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Controls } from "./lighting.ts"
import { detail, Island } from "./lighting-three.ts"

const panel = document.getElementById("ui")!
const picture = Browser.surface(Island, { size: [768, 432], label: "Windmill on a floating island" })

/** The page: a sky toggle and a camera distance, which change the renderer and never the mill. */
const LanternHill = Browser.node(Island, Effect.fnUntraced(function*(h, hillside) {
  const night = yield* hillside.night, distance = yield* hillside.distance
  return h.div(
    h.h1("Lantern Hill"),
    h.viewport(picture),
    h.nav(
      h.button.attrs({ type: "button" }).on("click", Controls.Sunset).children(night ? "Sunrise" : "Sunset"),
      h.label("Distance ", h.input.attrs({ type: "range", min: "7", max: "14", step: ".1", value: String(distance) })
        .on("input", ({ value }) => hillside.zoom(Number(value)))),
      h.output((night ? "Night" : "Day") + " · " + detail(distance) + " detail")
    )
  )
}))

const play = Browser.run(LanternHill, panel).pipe(
  Effect.scoped,
  Effect.provide([Input.layer(Input.bind(Controls, { Sunset: [] })), Layer.provide(Input.layerStore({ key: "lighting" }), KeyValueStore.layerMemory)])
)

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "WebGL 2 unavailable"
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
