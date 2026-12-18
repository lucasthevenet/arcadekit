import { Cause, Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Browser, Canvas, BrowserHost } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { Survey, survey, stars } from "./quality.ts"

const Settings = Schema.Struct({ position: Schema.Int, mode: Schema.String, heavy: Schema.Boolean })
const Message = UiSchema.TaggedEnum({ Pan: { position: Schema.Int }, Mode: { mode: Schema.String }, Simulate: {} })
const panel = document.getElementById("ui")!
const play = Effect.scoped(Effect.gen(function*() {
  const caps = yield* Quality.probe
  const choice = yield* Quality.select(caps, [{ name: "Canvas", requires: ["canvas"] }])
  const support = [choice.name, caps.webgl2 && "WebGL 2", caps.webgpu && "WebGPU", caps.offscreen && "OffscreenCanvas"]
    .filter(Boolean).join("  ·  ")

  // These settings and measurements belong to the display, independent of the game clock.
  let settings = Settings.make({ position: 640, mode: "auto", heavy: false })
  const auto = Quality.adaptive({ window: 8 })
  const scale = () => settings.mode === "auto" ? auto.resolution() : Number(settings.mode)
  let area = survey(settings.position)
  const Controls = Html.component({
    name: "Display", model: Settings, message: Message, events: Settings
  }).make({
    init: () => settings,
    update: ($, message) => {
      const next = message._tag === "Pan" ? { ...$.model, position: message.position } :
        message._tag === "Mode" ? { ...$.model, mode: message.mode } :
        { ...$.model, mode: "auto", heavy: !$.model.heavy }
      return $.set(next).emit(next)
    },
    view: (h, m) => {
      const option = (value: string, label: string) => h.option.attr("value", value).selected(m.mode === value).children(label)
      return h.nav(
        h.label("Pan ", h.input.attrs({ type: "range", min: "400", max: "3200" }).value(String(m.position))
          .on("input", ({ value }) => Message.Pan({ position: Number(value) }))),
        h.select.attr("aria-label", "Resolution").on("change", ({ value }) => Message.Mode({ mode: value })).children(
          option("auto", "Adaptive"), option("1", "High"), option(".75", "Medium"), option(".5", "Low")
        ),
        h.button.on("click", Message.Simulate()).children(m.heavy ? "Simulate 9 ms" : "Simulate 28 ms")
      )
    }
  })

  const planets = [640, 1400, 1920, 2560, 3120]
  const colors = ["#ffa778", "#66e1cd", "#c492f2"]
  const sky = Canvas.configure({ resolution: scale }).scene(Survey).make({
    size: [800, 400],
    view(h, f) {
      if (settings.mode === "auto") auto.sample(settings.heavy ? 28 : 9)
      const { camera, visible } = area
      return [h.rect("space", { x: 0, y: 0, width: 800, height: 400, fill: "#13183b" }),
        h.camera("sky", camera,
          ...visible.map(({ x, y, radius }, i) => h.circle("s" + i, {
            x, y, radius: radius * (.85 + .15 * Math.sin(i + f.model.phase * 2)), fill: ["#eaebff", "#e6b7ff", "#6cbdf2"][i % 3]!
          })),
          ...planets.map((x, i) => {
            const y = 610 + 41 * Math.sin(i * 7), r = 60 + 13 * (i % 3)
            const path = new Path2D()
            path.arc(x, y, r, 0, 2 * Math.PI)
            return h.group("planet" + i, {},
              h.path("globe", { path, fill: colors[i % 3]! }),
              h.group("surface", { mask: path },
                ...Array.from({ length: 9 }, (_, j) => h.rect("band" + j, {
                  x: x - r, y: y - r + j * r / 4.5, width: r * 2, height: 4 + (j % 3) * 2, fill: "#ffffff39"
                })),
                h.circle("shadow", { x: x + r * .64, y: y + r * .42, radius: r * 1.25, fill: "#18064555" })),
              h.circle("moon", { x: x + 124 * Math.cos(f.model.phase), y: y - 92 * Math.sin(f.model.phase), radius: 13, fill: "#fff1c2" }))
          }))]
    }
  })
  // The overview stays sharp when adaptive quality reduces the main view's resolution.
  const overview = Canvas.scene(Survey).make({
    size: [900, 64],
    view: (h, { model }) => [
      h.rect("space", { x: 0, y: 0, width: 900, height: 64, fill: "#13183b" }),
      h.rect("track", { x: 0, y: 31, width: 900, height: 2, fill: "#424770" }),
      ...planets.map((x, i) => h.group("planet" + i, {},
        h.circle("globe", { x: x / 4, y: 32, radius: 10 + i % 3, fill: colors[i % 3]! }),
        h.circle("moon", {
          x: x / 4 + 24 * Math.cos(model.phase), y: 32 - 18 * Math.sin(model.phase), radius: 3, fill: "#fff1c2"
        })
      )),
      h.paint("window", ctx => {
        ctx.strokeStyle = "#a4f2cb"
        ctx.lineWidth = 3
        ctx.strokeRect((settings.position - 400) / 4 + 2, 2, 196, 60)
      })
    ]
  })
  const StarCensus = Browser.scene(Survey).make({
    view: h => {
      const resolution = scale()
      return h.div(
        h.header(h.h1("Star Census"),
          h.output(`${Math.round(800 * resolution)} × ${Math.round(400 * resolution)} · ${area.visible.length}/${stars.length} stars`)),
        h.viewport(sky, { label: "A sky of stars with striped planets" }),
        h.viewport(overview, { label: "Planet overview and visible window", input: false }),
        Controls(h, { onEmit: next => {
          if (next.position !== settings.position) area = survey(next.position)
          settings = next
        } }),
        h.aside(support)
      )
    }
  })
  yield* BrowserHost.run(StarCensus, {}, panel)
}))

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "Unable to start graphics"
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
