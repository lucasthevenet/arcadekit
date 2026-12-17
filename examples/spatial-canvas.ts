import { Effect } from "effect"
import { Input } from "arcadekit"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { Configure, Select, Survey, positions, size, systems } from "./spatial.ts"

const stars = Array.from({ length: 235 }, (_, i) => ({
  x: (i * 131 + i * i * 19) % 960, y: (i * 179 + Math.floor(i / 3) * 71) % 480
}))

export const screen = Canvas.scene(Survey).make({
  size,
  bindings: {
    x: Input.pointer("x"), y: Input.pointer("y"), drag: Input.mouse(), touching: Input.touch(),
    touchX: Input.touchAxis("x"), touchY: Input.touchAxis("y")
  },
  triggers: [Input.press(Input.mouse(), new Select())],
  view(h, { world, model }) {
    const nodes: Canvas.Node[] = []
    const circle = (x: number, y: number, radius: number, fill: string) =>
      nodes.push(h.circle(String(nodes.length), { x, y, radius, fill }))
    const rect = (x: number, y: number, width: number, height: number, fill: string) =>
      nodes.push(h.rect(String(nodes.length), { x, y, width, height, fill }))
    const ring = (x: number, y: number, radius: number, color: string, step: number) => {
      const n = Math.ceil(2 * Math.PI * radius / step)
      for (let i = 0; i < n; i++) {
        const a = 2 * Math.PI * i / n
        circle(x + radius * Math.cos(a), y + radius * Math.sin(a), 1, color)
      }
    }
    for (const star of stars) circle(star.x, star.y, 0.9, "#95b5da66")
    if (model.mode === "grid") {
      for (let x = 64; x < size[0]; x += 64) rect(x, 0, 1, size[1], "#adcfff0d")
      for (let y = 64; y < size[1]; y += 64) rect(0, y, size[0], 1, "#adcfff0d")
    }
    for (const [x, y, radius] of systems) {
      ring(x, y, radius, "#879dc87a", 7)
      ring(x, y, radius * 0.54, "#879dc87a", 7)
      for (let r = 42; r > 12; r -= 4) circle(x, y, r, "#9b86ee09")
      circle(x, y, 15, "#887ad8")
      circle(x - 3, y - 3, 11, "#bcb1ff")
      circle(x - 6, y - 7, 4, "#e0deff")
    }
    const { x, y } = model.cursor
    const mint = "#5ef5cf"
    const honey = "#ffcf76"
    circle(x, y, model.radius, "#0aefb912")
    ring(x, y, model.radius, mint, 5)
    const hits = new Set(model.hits)
    for (const { id, at, moon } of positions(world)) {
      const nearest = id === model.closest
      const radius = moon ? 3 : 5
      if (nearest) {
        for (let i = 0; i < model.distance; i += 6) {
          circle(x + (at.x - x) * i / model.distance, y + (at.y - y) * i / model.distance, 1.25, honey)
        }
        ring(at.x, at.y, radius + 6, honey, 3)
      }
      const color = nearest ? honey : hits.has(id) ? mint : moon ? "#a2b6d1" : "#d7e6ff"
      circle(at.x, at.y, radius + 4, color + "24")
      circle(at.x, at.y, radius, color)
    }
    rect(x - 10, y - 1, 20, 2, mint)
    rect(x - 1, y - 10, 2, 20, mint)
    return nodes
  }
})

const Controls = Browser.scene(Survey).make({
  view: (h, m) => {
    const configure = (mode = m.mode, paused = m.paused, radius = m.radius) =>
      new Configure({ mode, paused, radius })
    return h.div.class("hud").children(
      h.header(
        h.h1("Orbit survey"),
        h.nav.attr("aria-label", "Survey controls").children(
          h.div(
            h.button.attrs({ id: "grid", "aria-pressed": m.mode === "grid" ? "true" : "false" })
              .on("click", configure("grid")).children("Grid"),
            h.button.attrs({ id: "bvh", "aria-pressed": m.mode === "bvh" ? "true" : "false", title: "Bounding volume hierarchy" })
              .on("click", configure("bvh")).children("BVH")
          ),
          h.button.attr("id", "pause").on("click", configure(m.mode, !m.paused)).children(m.paused ? "Resume" : "Pause")
        )
      ),
      h.section(
        h.div(h.small("In range"), h.strong(h.span.attr("id", "count").children(String(m.hits.length)), " / 60")),
        h.div(h.small("Nearest · distance"), h.strong.attr("id", "near").children(
          m.closest < 0 ? "—" : "#" + m.closest + " · " + m.distance.toFixed(1)
        )),
        h.label(h.small("Radius"),
          h.input.attrs({ id: "radius", type: "range", min: "25", max: "300" }).value(String(m.radius))
            .on("input", ({ value }) => configure(m.mode, m.paused, Number(value))),
          h.output.attrs({ for: "radius", id: "range" }).children(String(m.radius))
        )
      )
    )
  }
})

export const play = Effect.scoped(Effect.gen(function*() {
  const host = yield* BrowserHost.mountEffect(screen, {}, document.querySelector("canvas")!)
  yield* BrowserHost.attach(Controls, host, document.getElementById("ui")!)
  yield* host.awaitExit
}))
