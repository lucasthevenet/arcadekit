import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Nav } from "arcadekit/navigation"
import { Budget, chart, Controls, ControlsKeys, Harbor, HarborGame, Pick, type Tool } from "./navigation.ts"
import { boat as hull, buoy, cell, flag, height, paint, terrain, width } from "./harbor-art.ts"

// The sprites are offscreen canvases with two pixels to a unit, built once when the page loads this module.
const sea = paint(width, height, terrain)
const marker = paint(50, 50, buoy), target = paint(60, 60, flag)
const fleet = Array.from({ length: 8 }, (_, i) => paint(70, 70, c => hull(c, i * Math.PI / 4)))

/** The chart itself. The game holds the pilot's cursor, so the picture needs no state of its own. */
class ChartView extends Node.Service<ChartView>()("ChartView", {
  make: (harbor: Node.Observed<typeof Harbor>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const { boat } = harbor, tick = yield* harbor.tick, cursor = yield* harbor.cursor, map = yield* harbor.map
    const route = yield* boat.route, next = yield* boat.next, goal = yield* harbor.goal, arrived = yield* harbor.arrived
    const sailing = yield* boat.sailing, heading = yield* boat.heading
    // Only a boat under way is between two ticks. A reset puts it back in the port at once.
    const position = yield* (sailing ? Node.between(boat.position, Vec2.lerp) : boat.position)
    return h.paint("chart", ctx => {
      const px = (v: number) => (v + 0.5) * cell
      const sprite = (image: HTMLCanvasElement, { x, y }: Vec2.Vec2, lift = 0) => ctx.drawImage(
        image, px(x) - image.width / 4, px(y) - image.height / 4 - lift, image.width / 2, image.height / 2
      )
      const dot = ({ x, y }: Vec2.Vec2, radius: number, fill: string) => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.arc(px(x), px(y), radius, 0, 2 * Math.PI)
        ctx.fill()
      }
      const tint = ({ x, y }: Vec2.Vec2, fill: string) => {
        ctx.fillStyle = fill
        ctx.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2)
      }
      const bob = Math.sin(tick / 14)
      ctx.drawImage(sea, 0, 0, width, height)
      tint(cursor, "#ffffff38")
      for (const [y, row] of map.rows.entries()) for (const [x, cost] of row.entries()) {
        if (cost === 0 && chart.rows[y]![x]) sprite(marker, { x, y }, bob)
      }
      if (route._tag === "Searching") {
        for (const point of Nav.explored(route)) tint(point, "#ffe27955")
      } else if (route._tag === "Found") {
        let previous = position
        for (const point of route.path.slice(next)) {
          const n = Math.round(Vec2.distance(previous, point) * 3)
          for (let i = 0; i < n; i++) {
            const p = Vec2.lerp(previous, point, i / n)
            dot(p, 5.5, "#094457")
            dot(p, 3.6, "#ffdf6b")
          }
          previous = point
        }
      }
      if (!arrived) sprite(target, goal, (goal.y === 0 ? 0 : 16) + bob)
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
    })
  }))
}) {}

/** This machine's page. It holds the chart session, and the picture that follows it. */
class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Chart", HarborGame)
    yield* Node.follow(Harbor, ChartView, { in: match })
    return { match }
  })
}) {}
const screen = Browser.surface(Pilot, { size: [width, height] })

/** The HTML above the chart. It reads the same game the canvas draws, and its buttons are more of the pilot's input. */
const Helm = Browser.node(Harbor, Effect.fnUntraced(function*(h, { arrived, boat }) {
  const blocked = (yield* boat.route)._tag === "Unreachable"
  const sail = blocked ? "No route" : (yield* arrived) ? "Sail again"
    : (yield* boat.sailing) ? "Pause" : (yield* boat.next) ? "Resume" : "Set sail"
  return h.header.children(
    h.h1.children("Harbor Pilot"),
    h.nav.attrs({ "aria-label": "Boat controls" }).children(
      h.button.attrs({ id: "reset", type: "button" }).on("click", Controls.Clear).children(
        h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
          .children(h.path.attrs({ d: "M3 4v6h6 M3 10a9 9 0 1 1 2 8" })),
        "Reset"
      ),
      h.button.attrs({ id: "sail", type: "button" }).disabled(blocked).on("click", Controls.Sail).children(sail)
    )
  )
}))

/** The tools and the numbers below the chart. */
const Panel = Browser.node(Harbor, Effect.fnUntraced(function*(h, harbor) {
  const route = yield* harbor.boat.route, picked = yield* harbor.tool, budget = yield* harbor.budget
  const status = route._tag === "Unreachable" ? "No route" : route._tag === "Searching" ? "Plotting…"
    : (yield* harbor.arrived) ? "Arrived" : (yield* harbor.boat.sailing) ? "Underway"
    : (yield* harbor.boat.next) ? "Paused" : "Ready"
  const tool = (id: Tool, title: string, path: string) =>
    h.button.attrs({ id, type: "button", "aria-pressed": picked === id ? "true" : "false" })
      .on("click", new Pick({ tool: id })).children(
        h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attrs({ d: path })), title
      )
  return h.section.children(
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
        }).on("input", ({ value }) => new Budget({ budget: Number(value) })),
        h.output.attrs({ id: "value", for: "budget" }).children(String(budget))
      )
    )
  )
}))

const PilotView = Browser.node(Pilot, (h, { match }) => h.div(
  h.session(match, Helm),
  h.viewport(screen, {
    label: "Harbor map. Use the arrow keys and Enter to edit. Space toggles sailing and R resets."
  }),
  h.session(match, Panel)
))

/** The browser entry: one element holds the chart and the page around it, because both are one view tree. */
export const play = (element: HTMLElement) =>
  Browser.run(PilotView, element).pipe(
    Effect.scoped,
    Effect.provide([
      Canvas.configure({ pixelRatio: 2 }).layer,
      Layer.provide(Input.layerStore({ key: "navigation" }), KeyValueStore.layerMemory), Input.layer(ControlsKeys)
    ])
  )
