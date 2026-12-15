import { Effect, Stream } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Advance, flowers, height, home, Meadow, type Model, Pause, Reset, Select, sites, Sky, Weather, width } from "./ai.ts"
import { bee, meadow, paint } from "./meadow-art.ts"

const atHome = (m: Model) => Vec2.distance(m.bee.board.position, home) === 0

export const play = Effect.scoped(Effect.gen(function*() {
  const canvas = document.querySelector("canvas")!
  const day = paint(width, height, c => meadow(c, false))
  const shower = paint(width, height, c => meadow(c, true))
  const wings = Array.from({ length: 16 }, (_, i) =>
    paint(124, 124, c => bee(c, !!(i & 4), (i % 4) / 3, !!(i & 8))))
  const rain = paint(12, 23, c => {
    c.strokeStyle = "#eefaffaa"
    c.lineWidth = 2.4
    c.beginPath()
    c.moveTo(9, 1)
    c.lineTo(2, 21)
    c.stroke()
  })
  const choices = ([0, 1, 2] as const).map(flower => new Select({ flower }))
  const screen = Canvas.scene(Meadow).make({
    size: [width * 2, height * 2],
    onPress: {
      Space: new Pause(), KeyR: new Weather(), KeyN: new Advance(),
      Digit1: choices[0]!, Digit2: choices[1]!, Digit3: choices[2]!
    },
    view(h, frame) {
      const m = frame.model, board = m.bee.board
      const wet = Sky.matches(m.sky, "Wet")
      const time = m.paused ? m.time : m.time + frame.alpha
      const nodes: Canvas.Node[] = []
      const sprite = (image: HTMLCanvasElement, x: number, y: number) => nodes.push(h.image(String(nodes.length), {
        image, x: x * 2 - image.width / 2, y: y * 2 - image.height / 2, width: image.width, height: image.height
      }))
      sprite(wet ? shower : day, width / 2, height / 2)
      const x = m.paused ? board.position.x : frame.lerp(model => model.bee.board.position.x)
      const y = m.paused ? board.position.y : frame.lerp(model => model.bee.board.position.y)
      const target = wet || board.nectar !== null ? home : sites[m.flower]!
      const d = Vec2.distance(board.position, target)
      for (let r = 57; r < d; r += 18) {
        const p = Vec2.lerp({ x, y }, target, r / d)
        nodes.push(h.circle(String(nodes.length), { x: p.x * 2, y: p.y * 2, radius: 6.5, fill: "#483243a8" }))
      }
      if (wet) {
        const count = m.sky.value === "Rain" ? 120 : 45
        for (let i = 0; i < count; i++) {
          const drop = (i * 179 + time * (10 + i % 5)) % (height + 40) - 20
          sprite(rain, (i * 113 + width - drop * 0.35) % width, drop)
        }
      } else {
        for (let i = 0; i < 34; i++) {
          nodes.push(h.circle(String(nodes.length), {
            x: 2 * ((i * 137 + time * 0.45) % width), y: 2 * (126 + i * 61 % 250 + 14 * Math.sin(i * 13 + time / 32)),
            radius: 3 + i % 4, fill: "#fff9bfc9"
          }))
        }
      }
      const flap = Math.round(1.5 + 1.5 * Math.cos(time * 0.9))
      const image = wings[flap + (board.left ? 4 : 0) + (board.nectar !== null ? 8 : 0)]!
      sprite(image, x, y + Math.sin(time / 7) * 4 + (m.bee.active === "Gather" ? 19 : 0))
      return nodes
    }
  })
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  const listeners = new AbortController()
  const { signal } = listeners
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  const el = (id: string) => document.getElementById(id)!
  const send = (action: Weather | Pause | Reset | Advance | Select) => Effect.runSync(host.send(action))
  const click = (id: string, action: Weather | Pause | Reset | Advance | Select) =>
    el(id).addEventListener("click", () => send(action), { signal })
  click("weather", new Weather())
  click("pause", new Pause())
  click("advance", new Advance())
  click("reset", new Reset())
  choices.forEach((action, i) => click("flower" + i, action))
  canvas.addEventListener("click", e => {
    const rect = canvas.getBoundingClientRect()
    const point = Vec2.make((e.clientX - rect.left) * width / rect.width, (e.clientY - rect.top) * height / rect.height)
    const choice = choices[flowers.findIndex(f => Vec2.distance(f, point) < 100)]
    if (choice) send(choice)
  }, { signal })
  const label = (id: string, text: string) => {
    const target = el(id)
    if (target.textContent !== text) target.textContent = text
  }
  yield* Effect.forkScoped(host.changes(s => s.model).pipe(Stream.runForEach(m => Effect.sync(() => {
    const { active, board } = m.bee
    const wet = Sky.matches(m.sky, "Wet")
    const task = active === "Shelter" ? atHome(m) ? "Waiting for sunshine" : "Flying to shelter"
      : active === "Gather" ? "Gathering nectar" : active === "Store" ? "Storing honey"
      : board.nectar !== null ? "Carrying nectar" : "Flying to flower " + (m.flower + 1)
    const branch = active === "Shelter" ? "shelter" : board.nectar !== null ? "deliver" : "forage"
    for (const id of ["shelter", "deliver", "forage"]) el(id).classList.toggle("active", id === branch)
    choices.forEach((_, i) => {
      const button = el("flower" + i)
      const pressed = String(m.flower === i)
      if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed)
    })
    el("game").classList.toggle("wet", wet)
    el("game").classList.toggle("paused", m.paused)
    el("advance").toggleAttribute("disabled", !m.paused)
    label("sky", m.sky.value)
    label("weatherLabel", wet ? "Clear sky" : "Make it rain")
    label("pauseLabel", m.paused ? "Resume" : "Pause")
    label("honey", String(board.honey))
    label("task", task)
    label("elapsed", String(m.bee.elapsed))
    label("unit", m.bee.elapsed === 1 ? "tick" : "ticks")
  }))))
  yield* host.awaitExit
}))
