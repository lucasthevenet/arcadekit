import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Nav } from "arcadekit/navigation"
import { arrived, Budget, chart, Edit, Harbor, port, Reset, Toggle } from "./navigation.ts"
import { boat, buoy, cell, flag, height, paint, terrain, width } from "./harbor-art.ts"

const Tool = Schema.Literals(["buoy", "flag"])
const Message = UiSchema.TaggedEnum({ Choose: { tool: Tool } })
const Picker = Html.component({
  name: "MapTool", model: Tool, message: Message, events: Tool
}).make({
  init: () => "buoy",
  update: { Choose: ($, { tool }) => $.set(tool).emit(tool) },
  view: (h, tool) => {
    const button = (id: Edit["tool"], title: string, path: string) =>
      h.button.attrs({ id, "aria-pressed": tool === id ? "true" : "false" })
        .on("click", Message.Choose({ tool: id })).children(
          h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", path)), title
        )
    return h.div.class("controls").attrs({ role: "group", "aria-label": "Map tool" }).children(
      button("buoy", "Place buoy", "m6 16 4-10h4l4 10M9 11h6M12 6V3M2 19q2-2 5 0t5 0t5 0t5 0"),
      button("flag", "Move flag", "M5 21V3l15 5-15 6")
    )
  }
})

export const play = Effect.scoped(Effect.gen(function*() {
  const sea = paint(width, height, terrain)
  const marker = paint(50, 50, buoy), target = paint(60, 60, flag)
  const fleet = Array.from({ length: 8 }, (_, i) => paint(70, 70, c => boat(c, i * Math.PI / 4)))
  let cursor: Vec2.Vec2 | undefined
  let tool: Edit["tool"] = "buoy"
  const screen = Canvas.scene(Harbor).make({
    size: [width * 2, height * 2],
    profiles: [{ name: "Controls", onPress: { Space: new Toggle(), KeyR: new Reset() } }],
    view(h, m) {
      const { tick } = h
      const nodes: Canvas.Node[] = []
      const px = (v: number) => (v + 0.5) * cell * 2
      const sprite = (image: HTMLCanvasElement, { x, y }: Vec2.Vec2, lift = 0) =>
        nodes.push(h.image(String(nodes.length), {
          image, x: px(x) - image.width / 2, y: px(y) - image.height / 2 - lift * 2, width: image.width, height: image.height
        }))
      const dot = (p: Vec2.Vec2, radius: number, fill: string) =>
        nodes.push(h.circle(String(nodes.length), { x: px(p.x), y: px(p.y), radius: radius * 2, fill }))
      const tint = (p: Vec2.Vec2, fill: string) =>
        nodes.push(h.rect(String(nodes.length), {
          x: px(p.x) - cell + 2, y: px(p.y) - cell + 2, width: 2 * cell - 4, height: 2 * cell - 4, fill
        }))
      sprite(sea, Vec2.make((chart.width - 1) / 2, (chart.height - 1) / 2))
      if (cursor) tint(cursor, "#ffffff38")
      const bob = Math.sin(tick / 14)
      for (const [y, row] of m.map.rows.entries()) for (const [x, cost] of row.entries()) {
        if (cost === 0 && chart.rows[y]![x]) sprite(marker, { x, y }, bob)
      }
      const position = m.sailing ? Vec2.make(h.lerp(s => s.position.x), h.lerp(s => s.position.y)) : m.position
      const route = m.route
      if (route._tag === "Searching") {
        for (const point of Nav.explored(route)) tint(point, "#ffe27955")
      } else if (route._tag === "Found") {
        let previous = position
        for (let i = m.next; i < route.path.length; i++) {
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
      if (!arrived(m)) sprite(target, m.goal, (m.goal.y === 0 ? 0 : 16) + bob)
      if (m.sailing && route._tag === "Found") {
        const direction = Vec2.fromAngle(m.heading)
        for (let i = 0; i < 9; i++) {
          const d = (i + tick / 5) % 9
          const wake = Vec2.subtract(position, Vec2.scale(direction, 0.33 + d / 14))
          for (const side of [-1, 1]) {
            dot(Vec2.add(wake, Vec2.scale(Vec2.perpendicular(direction), side * (0.16 + d / 40))), 4 - d * 0.4, "#cbfaf0aa")
          }
        }
      }
      sprite(fleet[(Math.round(m.heading * 4 / Math.PI) + 8) % 8]!, position, bob)
      return nodes
    }
  })
  let revision = 0
  // Picking follows the canvas lifetime, even if the game keeps running.
  const pick = ({ canvas, send }: Browser.Surface<typeof Harbor.spec>) => Effect.gen(function*() {
    const listeners = new AbortController()
    const { signal } = listeners
    yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
    function pointer(e: MouseEvent) {
      const rect = canvas.getBoundingClientRect()
      return Vec2.make(Math.floor((e.clientX - rect.left) * chart.width / rect.width),
        Math.floor((e.clientY - rect.top) * chart.height / rect.height))
    }
    canvas.addEventListener("pointermove", e => { cursor = pointer(e) }, { signal })
    canvas.addEventListener("pointerleave", () => { cursor = undefined }, { signal })
    canvas.addEventListener("click", e => send(new Edit({ ...pointer(e), tool })), { signal })
    canvas.addEventListener("keydown", e => {
      const deltas: Record<string, readonly [number, number]> = {
        ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]
      }
      const d = deltas[e.code]
      if (d) {
        e.preventDefault()
        const p = cursor ?? port
        cursor = Vec2.make(Math.max(0, Math.min(chart.width - 1, p.x + d[0])),
          Math.max(0, Math.min(chart.height - 1, p.y + d[1])))
      } else if (e.code === "Enter" && cursor && !e.repeat) send(new Edit({ ...cursor, tool }))
    }, { signal })
  })
  const Controls = Browser.scene(Harbor).make({
    view: (h, m) => {
      const blocked = m.route._tag === "Unreachable"
      const status = blocked ? "No route" : m.route._tag === "Searching" ? "Plotting…" : arrived(m) ? "Arrived"
        : m.sailing ? "Underway" : m.next ? "Paused" : "Ready"
      const sail = blocked ? "No route" : arrived(m) ? "Sail again" : m.sailing ? "Pause" : m.next ? "Resume" : "Set sail"
      return h.div(
        h.header(
          h.h1("Harbor Pilot"),
          h.nav.attr("aria-label", "Boat controls").children(
            h.button.attr("id", "reset").on("click", () => {
              tool = "buoy"
              cursor = undefined
              revision++
              return new Reset()
            }).children(
              h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", "M3 4v6h6 M3 10a9 9 0 1 1 2 8")),
              "Reset"
            ),
            h.button.attr("id", "sail").disabled(blocked).on("click", new Toggle()).children(sail)
          )
        ),
        h.viewport(screen, {
          label: "Harbor map. Use the arrow keys and Enter to edit. Space toggles sailing and R resets.",
          onMount: pick
        }),
        h.section(
          Picker(h, { key: String(revision), onEmit: next => { tool = next } }),
          h.div.class("metric").children(h.small("Status"), h.strong.attrs({ id: "status", "aria-live": "polite" }).children(status)),
          h.div.class("metric").children(h.small("Route cost"),
            h.strong.attr("id", "cost").children(m.route._tag === "Found" ? m.route.cost.toFixed(1) : "—")),
          h.div.class("metric").children(h.small("Explored"), h.strong.attr("id", "expanded").children(String(m.route.expanded))),
          h.div.class("metric").children(
            h.small.attr("id", "budget-label").children("Cells per tick"),
            h.label(
              h.input.attrs({ id: "budget", type: "range", min: "1", max: "8", "aria-labelledby": "budget-label" })
                .value(String(m.budget)).on("input", ({ value }) => new Budget({ budget: Number(value) })),
              h.output.attrs({ id: "value", for: "budget" }).children(String(m.budget))
            )
          )
        )
      )
    }
  })
  yield* BrowserHost.run(Controls, {}, document.getElementById("ui")!)
}))
