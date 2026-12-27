import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { Controls, Display, stars } from "./quality.ts"

const panel = document.getElementById("ui")!
const planets = [640, 1400, 1920, 2560, 3120]
const colors = ["#ffa778", "#66e1cd", "#c492f2"]

interface Shown {
  readonly display: typeof Display.Service
}

/** The sky, which gives up resolution when drawing it takes too long. */
class Sky extends Node.Service<Sky>()("Sky", {
  make: Effect.fnUntraced(function*({ display }: Shown) {
    // A one millisecond budget: drawing the stars of one region stays under it, drawing all 2400 crosses it.
    const auto = Quality.adaptive({ window: 8, budgetMs: 1 })
    // A renderer asks for its resolution outside the tree, so this is a variable and not a state.
    let drawn = { resolution: auto.resolution(), cost: 0 }
    yield* Node.frame(() => Effect.gen(function*() {
      const { cost } = yield* Browser.screen, mode = yield* display.mode
      if (mode === "auto") auto.sample(cost)
      drawn = { resolution: mode === "auto" ? auto.resolution() : Number(mode), cost }
    }))
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const phase = yield* display.phase, { camera, visible } = yield* display.view
      const shown = (yield* display.heavy) ? stars : visible
      return [
        h.rect("space", { x: 0, y: 0, width: 800, height: 400, fill: "#13183b" }),
        h.camera("sky", camera,
          ...shown.map(({ x, y, radius }, i) => h.circle("s" + i, {
            x, y, radius: radius * (.85 + .15 * Math.sin(i + phase * 2)), fill: ["#eaebff", "#e6b7ff", "#6cbdf2"][i % 3]!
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
              h.circle("moon", { x: x + 124 * Math.cos(phase), y: y - 92 * Math.sin(phase), radius: 13, fill: "#fff1c2" }))
          }))
      ]
    })).pipe(Effect.provide(Canvas.configure({ resolution: () => drawn.resolution }).layer))
    return { drawn: Effect.sync(() => drawn) }
  })
}) {}

/** The overview stays sharp when adaptive quality reduces the sky's resolution. */
class Overview extends Node.Service<Overview>()("Overview", {
  make: ({ display }: Shown) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const phase = yield* display.phase, { position } = yield* display.view
    return [
      h.rect("space", { x: 0, y: 0, width: 900, height: 64, fill: "#13183b" }),
      h.rect("track", { x: 0, y: 31, width: 900, height: 2, fill: "#424770" }),
      ...planets.map((x, i) => h.group("planet" + i, {},
        h.circle("globe", { x: x / 4, y: 32, radius: 10 + i % 3, fill: colors[i % 3]! }),
        h.circle("moon", {
          x: x / 4 + 24 * Math.cos(phase), y: 32 - 18 * Math.sin(phase), radius: 3, fill: "#fff1c2"
        })
      )),
      h.paint("window", ctx => {
        ctx.strokeStyle = "#a4f2cb"
        ctx.lineWidth = 3
        ctx.strokeRect((position - 400) / 4 + 2, 2, 196, 60)
      })
    ]
  }))
}) {}

/** The page, with a surface for each of its pictures. */
class StarCensus extends Node.Service<StarCensus>()("StarCensus", {
  make: Effect.fnUntraced(function*() {
    const display = yield* Display.add("Display")
    const sky = yield* Sky.add("Sky", { display })
    yield* Overview.add("Overview", { display })
    return { display, sky }
  })
}) {}
const sky = Browser.surface(Sky, { size: [800, 400], label: "A sky of stars with striped planets" })
const overview = Browser.surface(Overview, { size: [900, 64], label: "Planet overview and visible window" })

const StarCensusView = Browser.node(StarCensus, Effect.fnUntraced(function*(h, { display, sky: { drawn } }) {
  const { position, visible } = yield* display.view, mode = yield* display.mode, heavy = yield* display.heavy
  const { resolution, cost } = yield* drawn
  const option = (value: string, label: string) =>
    h.option.attrs({ value }).selected(mode === value).children(label)
  return h.div.children(
    h.header(
      h.h1("Star Census"),
      h.output(
        `${Math.round(800 * resolution)} × ${Math.round(400 * resolution)} · ` +
        `${heavy ? stars.length : visible.length}/${stars.length} stars · ` +
        `${cost.toFixed(1)} ms`
      )
    ),
    ...h.nodes(sky, overview),
    h.nav(
      h.label("Pan ", h.input.attrs({ type: "range", min: "400", max: "3200", value: String(position) })
        .on("input", ({ value }) => display.pan(Number(value)))),
      h.select.attrs({ "aria-label": "Resolution" }).on("change", ({ value }) => display.choose(value)).children(
        option("auto", "Adaptive"), option("1", "High"), option(".75", "Medium"), option(".5", "Low")
      ),
      h.button.attrs({ type: "button" }).on("click", Controls.Load)
        .children(heavy ? "Cull offscreen stars" : "Draw every star")
    ),
    h.aside(support)
  )
}))

/** What this browser can do, read once before the page is mounted. */
let support = ""

const play = Effect.gen(function*() {
  const caps = yield* Quality.probe
  const choice = yield* Quality.select(caps, [{ name: "Canvas", requires: ["canvas"] }])
  support = [choice.name, caps.webgl2 && "WebGL 2", caps.webgpu && "WebGPU", caps.offscreen && "OffscreenCanvas"]
    .filter(Boolean).join("  ·  ")
  yield* Browser.run(StarCensusView, panel, { clock: Tick.fixed(30) })
}).pipe(
  Effect.scoped,
  Effect.provide([Canvas.layer, Input.layer(Input.bind(Controls, { Load: [] })), Layer.provide(Input.layerStore({ key: "quality" }), KeyValueStore.layerMemory)])
)

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "Unable to start graphics"
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
