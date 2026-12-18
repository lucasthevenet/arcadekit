import { Cause, Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Browser, BrowserHost } from "arcadekit/browser"
import { Mill } from "./lighting.ts"
import { detail, island } from "./lighting-three.ts"

// These controls only change the renderer. The mill can keep turning without them.
const Settings = Schema.Struct({ night: Schema.Boolean, distance: Schema.Finite })
const Message = UiSchema.TaggedEnum({ Toggle: {}, Zoom: { distance: Schema.Finite } })
const panel = document.getElementById("ui")!
const play = Effect.scoped(Effect.gen(function*() {
  let settings = Settings.make({ night: false, distance: 8 })
  const Island = island(() => settings)
  const Controls = Html.component({
    name: "Lighting", model: Settings, message: Message, events: Settings
  }).make({
    init: () => settings,
    update: ($, message) => {
      const next = message._tag === "Toggle"
        ? { ...$.model, night: !$.model.night }
        : { ...$.model, distance: message.distance }
      return $.set(next).emit(next)
    },
    view: (h, { night, distance }) => h.nav(
      h.button.on("click", Message.Toggle()).children(night ? "Sunrise" : "Sunset"),
      h.label("Distance ", h.input.attrs({ type: "range", min: "7", max: "14", step: ".1" })
        .value(String(distance)).on("input", ({ value }) => Message.Zoom({ distance: Number(value) }))),
      h.output((night ? "Night" : "Day") + " · " + detail(distance) + " detail")
    )
  })
  const LanternHill = Browser.scene(Mill).make({
    view: h => h.div(
      h.h1("Lantern Hill"),
      h.viewport(Island, { label: "Windmill on a floating island" }),
      Controls(h, { onEmit: next => { settings = next } })
    )
  })
  yield* BrowserHost.run(LanternHill, {}, panel)
}))

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "WebGL 2 unavailable"
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
