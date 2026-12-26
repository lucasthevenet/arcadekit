import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Scanner, size, Survey, SurveyGame, systems } from "./spatial.ts"

const stars = Array.from({ length: 235 }, (_, i) => ({
  x: (i * 131 + i * i * 19) % 960, y: (i * 179 + Math.floor(i / 3) * 71) % 480
}))

class ChartView extends Node.Service<ChartView>()("ChartView", {
  make: (survey: Node.Observed<typeof Survey>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const { mode, radius: reach } = yield* survey.settings, { x, y } = yield* survey.cursor
    const { hits: found, closest, distance } = yield* survey.found, satellites = yield* survey.satellites
    return h.paint("chart", ctx => {
      const circle = (x: number, y: number, radius: number, fill: string) => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, 2 * Math.PI)
        ctx.fill()
      }
      const rect = (x: number, y: number, width: number, height: number, fill: string) => {
        ctx.fillStyle = fill
        ctx.fillRect(x, y, width, height)
      }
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
      for (const { id, at, moon } of satellites) {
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
    })
  }))
}) {}

/** The page. It holds the survey, and the chart that follows it. */
class Station extends Node.Service<Station>()("Station", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Survey", Session.local(SurveyGame))
    yield* Node.follow(Survey, ChartView, { in: match })
    return { match }
  })
}) {}
const screen = Browser.surface(Station, { size })

const Controls = Browser.node(Survey, Effect.fnUntraced(function*(h, survey) {
  const now = yield* survey.settings
  return h.header(
    h.h1("Orbit survey"),
    h.nav.attr("aria-label", "Survey controls").children(
      h.div(
        h.button.attrs({ id: "grid", "aria-pressed": now.mode === "grid" ? "true" : "false" })
          .on("click", Scanner.Configure({ ...now, mode: "grid" })).children("Grid"),
        h.button.attrs({ id: "bvh", "aria-pressed": now.mode === "bvh" ? "true" : "false", title: "Bounding volume hierarchy" })
          .on("click", Scanner.Configure({ ...now, mode: "bvh" })).children("BVH")
      ),
      h.button.attr("id", "pause").on("click", Scanner.Configure({ ...now, paused: !now.paused }))
        .children(now.paused ? "Resume" : "Pause")
    )
  )
}))

const Findings = Browser.node(Survey, Effect.fnUntraced(function*(h, survey) {
  const now = yield* survey.settings, { hits, closest, distance } = yield* survey.found
  return h.section(
    h.div(h.small("In range"), h.strong(h.span.attr("id", "count").children(String(hits.length)), " / 60")),
    h.div(h.small("Nearest · distance"), h.strong.attr("id", "near").children(
      closest < 0 ? "—" : "#" + closest + " · " + distance.toFixed(1)
    )),
    h.label(h.small("Radius"),
      h.input.attrs({ id: "radius", type: "range", min: "25", max: "300" }).value(String(now.radius))
        .on("input", ({ value }) => Scanner.Configure({ ...now, radius: Number(value) })),
      h.output.attrs({ for: "radius", id: "range" }).children(String(now.radius))
    )
  )
}))

const StationView = Browser.node(Station, (h, { match }) => h.main(
  h.session(match, Controls),
  h.viewport(screen, { label: "Five planets, each with eight satellites and four moons" }),
  h.session(match, Findings)
))

export const play = Browser.run(StationView, document.getElementById("ui")!, { actions: [Scanner] }).pipe(
  Effect.scoped,
  Effect.provide([Canvas.layer, Layer.provide(Input.layerBindings({ key: "spatial" }), KeyValueStore.layerMemory)])
)
