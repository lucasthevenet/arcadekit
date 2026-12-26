import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { positions, Scanner, size, Survey, SurveyGame, systems } from "./spatial.ts"

const stars = Array.from({ length: 235 }, (_, i) => ({
  x: (i * 131 + i * i * 19) % 960, y: (i * 179 + Math.floor(i / 3) * 71) % 480
}))

export const Chart = Canvas.node(Survey, { size }, Effect.fnUntraced(function*(h, survey) {
  const { mode, radius: reach } = yield* survey.settings, { x, y } = yield* survey.cursor
  const { hits: found, closest, distance } = yield* survey.found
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
  if (mode === "grid") {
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
  const mint = "#5ef5cf"
  const honey = "#ffcf76"
  circle(x, y, reach, "#0aefb912")
  ring(x, y, reach, mint, 5)
  const hits = new Set(found)
  for (const { id, at, moon } of positions(yield* survey.space)) {
    const nearest = id === closest
    const radius = moon ? 3 : 5
    if (nearest) {
      for (let i = 0; i < distance; i += 6) {
        circle(x + (at.x - x) * i / distance, y + (at.y - y) * i / distance, 1.25, honey)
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
}))

const SurveyView = Browser.node(Survey, Effect.fnUntraced(function*(h, survey) {
  const now = yield* survey.settings, { hits, closest, distance } = yield* survey.found
  const configure = (change: Partial<typeof now>) => Scanner.Configure({ ...now, ...change })
  return h.div(
    h.header(
      h.h1("Orbit survey"),
      h.nav.attr("aria-label", "Survey controls").children(
        h.div(
          h.button.attrs({ id: "grid", "aria-pressed": now.mode === "grid" ? "true" : "false" })
            .on("click", configure({ mode: "grid" })).children("Grid"),
          h.button.attrs({ id: "bvh", "aria-pressed": now.mode === "bvh" ? "true" : "false", title: "Bounding volume hierarchy" })
            .on("click", configure({ mode: "bvh" })).children("BVH")
        ),
        h.button.attr("id", "pause").on("click", configure({ paused: !now.paused })).children(now.paused ? "Resume" : "Pause")
      )
    ),
    h.viewport(Chart, { label: "Five planets, each with eight satellites and four moons" }),
    h.section(
      h.div(h.small("In range"), h.strong(h.span.attr("id", "count").children(String(hits.length)), " / 60")),
      h.div(h.small("Nearest · distance"), h.strong.attr("id", "near").children(
        closest < 0 ? "—" : "#" + closest + " · " + distance.toFixed(1)
      )),
      h.label(h.small("Radius"),
        h.input.attrs({ id: "radius", type: "range", min: "25", max: "300" }).value(String(now.radius))
          .on("input", ({ value }) => configure({ radius: Number(value) })),
        h.output.attrs({ for: "radius", id: "range" }).children(String(now.radius))
      )
    )
  )
}))

export const play = Browser.run(Browser.game(SurveyGame, SurveyView), document.getElementById("ui")!, { actions: [Scanner] }).pipe(
  Effect.scoped,
  Effect.provide(Layer.provide(Input.layerBindings({ key: "spatial" }), KeyValueStore.layerMemory))
)
