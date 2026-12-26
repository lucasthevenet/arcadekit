import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Nav } from "arcadekit/navigation"
import { chart, Controls, Harbor, Pilot, type Tool } from "./navigation.ts"
import { boat as hull, buoy, cell, flag, height, paint, terrain, width } from "./harbor-art.ts"

// The sprites are offscreen canvases, built once when the page loads this module.
const sea = paint(width, height, terrain)
const marker = paint(50, 50, buoy), target = paint(60, 60, flag)
const fleet = Array.from({ length: 8 }, (_, i) => paint(70, 70, c => hull(c, i * Math.PI / 4)))

/** The chart itself. The game holds the pilot's cursor, so the canvas needs no state of its own. */
export const MapView = Canvas.node(Harbor, { size: [width * 2, height * 2] }, Effect.fnUntraced(function*(h, harbor) {
  const { tick } = h, { boat } = harbor
  const sailing = yield* boat.sailing, heading = yield* boat.heading
  const nodes: Canvas.Node[] = []
  const px = (v: number) => (v + 0.5) * cell * 2
  const sprite = (image: HTMLCanvasElement, { x, y }: Vec2.Vec2, lift = 0) =>
    nodes.push(h.image(String(nodes.length), {
      image, x: px(x) - image.width / 2, y: px(y) - image.height / 2 - lift * 2,
      width: image.width, height: image.height
    }))
  const dot = (p: Vec2.Vec2, radius: number, fill: string) =>
    nodes.push(h.circle(String(nodes.length), { x: px(p.x), y: px(p.y), radius: radius * 2, fill }))
  const tint = (p: Vec2.Vec2, fill: string) =>
    nodes.push(h.rect(String(nodes.length), {
      x: px(p.x) - cell + 2, y: px(p.y) - cell + 2, width: 2 * cell - 4, height: 2 * cell - 4, fill
    }))
  sprite(sea, Vec2.make((chart.width - 1) / 2, (chart.height - 1) / 2))
  tint(yield* harbor.cursor, "#ffffff38")
  const bob = Math.sin(tick / 14)
  for (const [y, row] of (yield* harbor.map).rows.entries()) for (const [x, cost] of row.entries()) {
    if (cost === 0 && chart.rows[y]![x]) sprite(marker, { x, y }, bob)
  }
  const position = sailing
    ? Vec2.make(h.lerp(it => Effect.map(it.boat.position, at => at.x)), h.lerp(it => Effect.map(it.boat.position, at => at.y)))
    : yield* boat.position
  const route = yield* boat.route, goal = yield* harbor.goal
  if (route._tag === "Searching") {
    for (const point of Nav.explored(route)) tint(point, "#ffe27955")
  } else if (route._tag === "Found") {
    let previous = position
    for (let i = yield* boat.next; i < route.path.length; i++) {
      const point = route.path[i]!
      const n = Math.round(Vec2.distance(previous, point) * 3)
      for (let j = 0; j < n; j++) {
        const p = Vec2.lerp(previous, point, j / n)
        dot(p, 5.5, "#094457")
        dot(p, 3.6, "#ffdf6b")
      }
      previous = point
    }
  }
  if (!(yield* harbor.arrived)) sprite(target, goal, (goal.y === 0 ? 0 : 16) + bob)
  if (sailing && route._tag === "Found") {
    const direction = Vec2.fromAngle(heading)
    for (let i = 0; i < 9; i++) {
      const d = (i + tick / 5) % 9
      const wake = Vec2.subtract(position, Vec2.scale(direction, 0.33 + d / 14))
      for (const side of [-1, 1]) {
        dot(Vec2.add(wake, Vec2.scale(Vec2.perpendicular(direction), side * (0.16 + d / 40))), 4 - d * 0.4, "#cbfaf0aa")
      }
    }
  }
  sprite(fleet[(Math.round(heading * 4 / Math.PI) + 8) % 8]!, position, bob)
  return nodes
}))

/** The page around the chart. It reads the same game the canvas draws, and its buttons are more of the pilot's input. */
export const ChartView = Browser.node(Harbor, Effect.fnUntraced(function*(h, harbor) {
  const route = yield* harbor.boat.route, sailing = yield* harbor.boat.sailing, next = yield* harbor.boat.next
  const arrived = yield* harbor.arrived, picked = yield* harbor.tool, budget = yield* harbor.budget
  const blocked = route._tag === "Unreachable"
  const status = blocked ? "No route" : route._tag === "Searching" ? "Plotting…" : arrived ? "Arrived"
    : sailing ? "Underway" : next ? "Paused" : "Ready"
  const sail = blocked ? "No route" : arrived ? "Sail again" : sailing ? "Pause" : next ? "Resume" : "Set sail"
  const tool = (id: Tool, title: string, path: string) =>
    h.button.attrs({ id, type: "button", "aria-pressed": picked === id ? "true" : "false" })
      .on("click", Controls.Pick({ tool: id })).children(
        h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attrs({ d: path })), title
      )
  return h.div.children(
    h.header.children(
      h.h1.children("Harbor Pilot"),
      h.nav.attrs({ "aria-label": "Boat controls" }).children(
        h.button.attrs({ id: "reset", type: "button" }).on("click", Controls.Clear).children(
          h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
            .children(h.path.attrs({ d: "M3 4v6h6 M3 10a9 9 0 1 1 2 8" })),
          "Reset"
        ),
        h.button.attrs({ id: "sail", type: "button" }).disabled(blocked).on("click", Controls.Sail).children(sail)
      )
    ),
    h.viewport(MapView, {
      label: "Harbor map. Use the arrow keys and Enter to edit. Space toggles sailing and R resets."
    }),
    h.section.children(
      h.div.attrs({ class: "controls", role: "group", "aria-label": "Map tool" }).children(
        tool("buoy", "Place buoy", "m6 16 4-10h4l4 10M9 11h6M12 6V3M2 19q2-2 5 0t5 0t5 0t5 0"),
        tool("flag", "Move flag", "M5 21V3l15 5-15 6")
      ),
      h.div.attrs({ class: "metric" }).children(
        h.small.children("Status"),
        h.strong.attrs({ id: "status", "aria-live": "polite" }).children(status)
      ),
      h.div.attrs({ class: "metric" }).children(
        h.small.children("Route cost"),
        h.strong.attrs({ id: "cost" }).children(route._tag === "Found" ? route.cost.toFixed(1) : "—")
      ),
      h.div.attrs({ class: "metric" }).children(
        h.small.children("Explored"),
        h.strong.attrs({ id: "expanded" }).children(String(route.expanded))
      ),
      h.div.attrs({ class: "metric" }).children(
        h.small.attrs({ id: "budget-label" }).children("Cells per tick"),
        h.label.children(
          h.input.attrs({
            id: "budget", type: "range", min: "1", max: "8", value: String(budget),
            "aria-labelledby": "budget-label"
          }).on("input", ({ value }) => Controls.Budget({ budget: Number(value) })),
          h.output.attrs({ id: "value", for: "budget" }).children(String(budget))
        )
      )
    )
  )
}))

/** The root view: the page holds the session. */
export const PilotView = Browser.node(Pilot, (h, { match }) => h.session(match, ChartView))

/** The browser entry: one element holds the chart and the page around it, because both are one view tree. */
export const play = (element: HTMLElement) =>
  Browser.run(PilotView, element, { actions: [Controls] }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provide(Input.layerBindings({ key: "navigation" }), KeyValueStore.layerMemory))
  )
