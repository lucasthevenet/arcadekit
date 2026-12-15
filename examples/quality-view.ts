import { Effect } from "effect"
import { Canvas, BrowserHost } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { Survey, survey, stars } from "./quality.ts"

const canvas = document.querySelector("canvas")!
const position = document.querySelector("input")!
const mode = document.querySelector("select")!
const output = document.querySelector("output")!
const stats = document.querySelector("aside")!
const simulate = document.querySelector("button")!
let heavy = false
const auto = Quality.adaptive({ window: 8 })
const scale = () => mode.value === "auto" ? auto.resolution() : Number(mode.value)
simulate.onclick = () => {
  mode.value = "auto"
  heavy = !heavy
  simulate.textContent = heavy ? "Simulate 9 ms" : "Simulate 28 ms"
}
const planets = [640, 1400, 1920, 2560, 3120]
const screen = Canvas.configure({ resolution: scale }).scene(Survey).make({
  size: [800, 400],
  view(h, f) {
    if (mode.value === "auto") auto.sample(heavy ? 28 : 9)
    const { camera, visible } = survey(Number(position.value))
    const text = `${Math.round(800 * scale())} × ${Math.round(400 * scale())} · ${visible.length}/${stars.length} stars`
    if (output.value !== text) output.value = text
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
            h.path("globe", { path, fill: ["#ffa778", "#66e1cd", "#c492f2"][i % 3]! }),
            h.group("surface", { mask: path },
              ...Array.from({ length: 9 }, (_, j) => h.rect("band" + j, {
                x: x - r, y: y - r + j * r / 4.5, width: r * 2, height: 4 + (j % 3) * 2, fill: "#ffffff39"
              })),
              h.circle("shadow", { x: x + r * .64, y: y + r * .42, radius: r * 1.25, fill: "#18064555" })),
            h.circle("moon", { x: x + 124 * Math.cos(f.model.phase), y: y - 92 * Math.sin(f.model.phase), radius: 13, fill: "#fff1c2" }))
        }))]
  }
})
Effect.runPromise(Effect.gen(function*() {
  const caps = yield* Quality.probe
  const choice = yield* Quality.select(caps, [{ name: "Canvas", requires: ["canvas"] }])
  stats.textContent = [choice.name, caps.webgl2 && "WebGL 2", caps.webgpu && "WebGPU", caps.offscreen && "OffscreenCanvas"]
    .filter(Boolean).join("  ·  ")
  yield* BrowserHost.run(screen, {}, canvas)
})).catch(error => { stats.textContent = "Unable to start graphics"; console.error(error) })
