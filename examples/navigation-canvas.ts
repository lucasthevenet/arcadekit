import { Effect, Stream } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Nav } from "arcadekit/navigation"
import { arrived, Budget, chart, Edit, Harbor, port, Reset, Toggle } from "./navigation.ts"
import { boat, buoy, cell, flag, height, paint, terrain, width } from "./harbor-art.ts"

export const play = Effect.scoped(Effect.gen(function*() {
  const canvas = document.querySelector("canvas")!
  const sea = paint(width, height, terrain)
  const marker = paint(50, 50, buoy), target = paint(60, 60, flag)
  const fleet = Array.from({ length: 8 }, (_, i) => paint(70, 70, c => boat(c, i * Math.PI / 4)))
  let cursor: Vec2.Vec2 | undefined
  let tool: Edit["tool"] = "buoy"
  const screen = Canvas.scene(Harbor).make({
    size: [width * 2, height * 2],
    onPress: { Space: new Toggle(), KeyR: new Reset() },
    view(h, frame) {
      const { model: m, tick } = frame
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
      const position = m.sailing ? Vec2.make(frame.lerp(s => s.position.x), frame.lerp(s => s.position.y)) : m.position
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
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  const el = (id: string) => document.getElementById(id)!
  const sail = document.querySelector<HTMLButtonElement>("#sail")!
  const slider = document.querySelector<HTMLInputElement>("#budget")!
  const listeners = new AbortController()
  const { signal } = listeners
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  const send = (action: Edit | Toggle | Reset | Budget) => Effect.runSync(host.send(action))
  const choose = (value: typeof tool) => {
    tool = value
    el("buoy").setAttribute("aria-pressed", String(tool === "buoy"))
    el("flag").setAttribute("aria-pressed", String(tool === "flag"))
    el("hint").textContent = tool === "buoy" ? "Tap water to add or remove a buoy." : "Tap open water to move the finish flag."
  }
  el("buoy").addEventListener("click", () => choose("buoy"), { signal })
  el("flag").addEventListener("click", () => choose("flag"), { signal })
  sail.addEventListener("click", () => send(new Toggle()), { signal })
  el("reset").addEventListener("click", () => {
    choose("buoy")
    cursor = undefined
    send(new Reset())
  }, { signal })
  slider.addEventListener("input", () => send(new Budget({ budget: slider.valueAsNumber })), { signal })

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

  yield* Effect.forkScoped(host.changes(s => s.model).pipe(Stream.runForEach(m => Effect.sync(() => {
    const blocked = m.route._tag === "Unreachable"
    const status = blocked ? "No route" : m.route._tag === "Searching" ? "Plotting…" : arrived(m) ? "Arrived"
      : m.sailing ? "Underway" : m.next ? "Paused" : "Ready"
    const label = (id: string, text: string) => {
      if (el(id).textContent !== text) el(id).textContent = text
    }
    sail.disabled = blocked
    label("sail", blocked ? "No route" : arrived(m) ? "Sail again" : m.sailing ? "Pause" : m.next ? "Resume" : "Set sail")
    label("status", status)
    label("cost", m.route._tag === "Found" ? m.route.cost.toFixed(1) : "—")
    label("expanded", String(m.route.expanded))
    label("value", String(m.budget))
    if (slider.valueAsNumber !== m.budget) slider.valueAsNumber = m.budget
  }))))
  yield* host.awaitExit
}))
