import { Effect, Schema, Stream } from "effect"
import { Action, Event, Input, Scene, Tick } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"

// Each lane has the same contract, independent of who is holding a controller.
const seats = Input.seats(["coral", "mint"], {
  move: Input.axis(), touching: Input.button(), target: Input.axis()
})
const gates = [-0.45, 0.32, 0.7, -0.2, -0.72, 0.52, 0, -0.5, 0.73, 0.34, -0.6, 0.1]
const period = 90
const finish = gates.length * period
const halfGap = 0.24
const Vehicle = Schema.Struct({ x: Schema.Finite, score: Schema.Int })
const start = { x: 0, score: 0 }
const initial = { time: 0, running: false, coral: start, mint: start }

class Toggled extends Event.make("Toggled") {}
class Toggle extends Action.make("Toggle", { events: [Toggled] }) {}

export const Rush = Scene.define({
  name: "GateRush", clock: Tick.fixed(60),
  input: { ...seats.layout, drag: Input.button(), cursor: Input.axis() },
  model: Schema.Struct({ time: Schema.Int, running: Schema.Boolean, coral: Vehicle, mint: Vehicle }),
  actions: [Toggle]
}).logic({
  init: () => initial,
  update: {
    Toggle: $ => $.set($.model.time === finish
      ? { ...initial, running: true }
      : { ...$.model, running: !$.model.running }).emit(new Toggled())
  },
  step($) {
    const m = $.model
    if (!m.running && m.time > 0) return m
    const time = m.time + Number(m.running)
    const gate = time > 0 && time % period === 0 ? gates[time / period - 1] : undefined
    function move(player: typeof seats.players[number]) {
      const input = seats.read($.input, player)
      const previous = m[player]
      const mouse = $.input.drag && ($.input.cursor < 0 ? "coral" : "mint") === player
      const target = input.touching ? input.target : mouse
        ? 2 * $.input.cursor + (player === "coral" ? 1 : -1)
        : previous.x + input.move * 1.8 * $.dt
      const x = Math.min(0.9, Math.max(-0.9, target))
      const point = gate !== undefined && Math.abs(x - gate) <= halfGap
      return { x, score: previous.score + Number(point) }
    }
    return { time, running: m.running && time < finish, coral: move("coral"), mint: move("mint") }
  }
})

function lane(pad: number, keys: Input.Keys) {
  const zone = { x: pad / 2, y: 0, width: 0.5, height: 1 }
  return {
    move: Input.strongest(keys, Input.analog(Input.gamepadAxis("LeftX", pad), { deadZone: 0.15, quantize: 64 })),
    touching: Input.touch(zone), target: Input.touchAxis("x", zone)
  }
}
const letters = Input.keys("KeyA", "KeyD")
const arrows = Input.keys("ArrowLeft", "ArrowRight")
const bindings = (swap: boolean) => seats.bindings({
  coral: lane(0, swap ? arrows : letters), mint: lane(1, swap ? letters : arrows)
})
const colors = { coral: "#ff937b", mint: "#67e2c4" }
const ship = ["    w    ", "    x    ", "   xwx   ", "  xxwxx  ", " xx...xx ", "xxx...xxx", "x  xxx  x"]
const size = 480

export const screen = Canvas.scene(Rush).make({
  size: [2 * size, 408],
  bindings: { ...bindings(false), drag: Input.mouse(), cursor: Input.pointer("x") },
  triggers: [Input.press(Input.any(Input.key("Space"), Input.gamepad("South"), Input.gamepad("South", 1)), new Toggle())],
  view(h, frame) {
    const nodes: Canvas.Node[] = []
    const rect = (x: number, y: number, width: number, height: number, fill: string) =>
      nodes.push(h.rect(String(nodes.length), { x, y, width, height, fill }))
    const time = frame.lerp(m => m.time)
    const marker = 334
    for (const [index, player] of seats.players.entries()) {
      const left = index * size
      const color = colors[player]
      const at = (x: number) => left + (x + 1) * size / 2
      rect(left, 0, size, 408, "#101a30")
      for (let i = 1; i < 10; i++) rect(left + i * 48, 0, 1, 408, "#1c2841")
      for (let y = time * 2 % 48; y < 408; y += 48) rect(left, y, size, 1, "#1c2841")
      for (const x of [left, left + size - 8]) {
        rect(x, 0, 8, 408, "#22314b")
        for (let y = time * 3 % 48 - 48; y < 408; y += 48) rect(x, y, 8, 20, color + "80")
      }
      for (let i = 0; i < gates.length; i++) {
        const y = marker + (time / period - i - 1) * 218
        if (y < -24 || y > 424) continue
        const a = at(gates[i]! - halfGap)
        const b = at(gates[i]! + halfGap)
        rect(left + 8, y - 4, a - left - 8, 8, "#394863")
        rect(b, y - 4, left + size - b - 8, 8, "#394863")
        rect(a, y - 10, b - a, 20, color + "19")
        for (const x of [a, b]) {
          rect(x - 6, y - 13, 12, 26, color)
          rect(x - 3, y - 9, 6, 5, "#f4f9ff")
        }
        for (let x = a + 12; x < b - 8; x += 12) rect(x, y, 6, 2, color)
      }
      const x = at(frame.lerp(m => m[player].x))
      rect(left + 8, marker, size - 16, 1, color + "66")
      rect(x - 18, marker + 6, 36, 70, color + "12")
      rect(x - 9, marker + 6, 18, 54, color + "38")
      rect(x - 4, marker + 13, 8, time % 6 < 3 ? 18 : 27, color)
      for (const [row, line] of ship.entries()) for (const [col, pixel] of [...line].entries()) {
        if (pixel !== " ") rect(x + col * 5 - 22, marker + 5 * row - 18, 5, 5,
          pixel === "x" ? color : pixel === "w" ? "#fff" : "#151e34")
      }
    }
    return nodes
  }
})

export const play = Effect.scoped(Effect.gen(function*() {
  const canvas = document.querySelector("canvas")!
  const el = (id: string) => document.getElementById(id)!
  const label = (id: string, value: string) => {
    const node = el(id)
    if (node.textContent !== value) node.textContent = value
  }
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  const listeners = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  let swapped = false
  el("swap").addEventListener("click", () => {
    swapped = !swapped
    Effect.runSync(host.input.rebind({ bindings: bindings(swapped) }))
    el("left").textContent = swapped ? "← →" : "A D"
    el("right").textContent = swapped ? "A D" : "← →"
    canvas.focus({ preventScroll: true })
  }, { signal: listeners.signal })
  el("toggle").addEventListener("click", () => {
    Effect.runSync(host.send(new Toggle()))
    canvas.focus({ preventScroll: true })
  }, { signal: listeners.signal })
  yield* Effect.forkScoped(host.changes(s => s.model).pipe(Stream.runForEach(m => Effect.sync(() => {
    for (const p of seats.players) label(p, String(m[p].score).padStart(2, "0"))
    label("toggle", m.running ? "Pause" : m.time === finish ? "Play again" : m.time ? "Resume" : "Start run")
    label("status", m.time === finish
      ? m.coral.score === m.mint.score ? "Tie game" : m.coral.score > m.mint.score ? "Coral wins" : "Mint wins"
      : m.running ? "Gate " + (1 + Math.floor(m.time / period)) + " / " + gates.length : m.time ? "Paused" : "12 gates")
    el("progress").style.width = (100 * m.time / finish) + "%"
  }))))
  canvas.focus({ preventScroll: true })
  yield* host.awaitExit
}))
