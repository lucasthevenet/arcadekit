import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Input } from "arcadekit"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { finish, gates, halfGap, period, Rush, seats, Toggle } from "./input.ts"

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

const Keys = UiSchema.TaggedEnum({ Swap: {} })
const Keyboard = Html.component({
  name: "Keyboard", model: Schema.Boolean, message: Keys, events: Schema.Boolean
}).make({
  init: () => false,
  update: { Swap: $ => $.set(!$.model).emit(!$.model) },
  view: (h, swapped) => h.aside(
    h.span(h.kbd.attr("id", "left").children(swapped ? "← →" : "A D"), " Coral"),
    h.button.attr("id", "swap").on("click", Keys.Swap()).children("Swap keys"),
    h.span(h.kbd("Space"), " Start / pause"),
    h.span(h.kbd.attr("id", "right").children(swapped ? "A D" : "← →"), " Mint")
  )
})

export const play = Effect.scoped(Effect.gen(function*() {
  let surface: Browser.Surface<typeof Rush.spec> | undefined
  const focus = () => surface?.canvas.focus({ preventScroll: true })
  const connect = (mounted: Browser.Surface<typeof Rush.spec>) => Effect.acquireRelease(
    Effect.sync(() => { surface = mounted; focus() }),
    () => Effect.sync(() => { surface = undefined })
  )
  const Controls = Browser.scene(Rush).make({
    view: (h, m) => {
      const toggle = m.running ? "Pause" : m.time === finish ? "Play again" : m.time ? "Resume" : "Start run"
      const status = m.time === finish
        ? m.coral.score === m.mint.score ? "Tie game" : m.coral.score > m.mint.score ? "Coral wins" : "Mint wins"
        : m.running ? "Gate " + (1 + Math.floor(m.time / period)) + " / " + gates.length : m.time ? "Paused" : gates.length + " gates"
      const score = (id: typeof seats.players[number], name: string) =>
        h.article(h.strong.attr("id", id).children(String(m[id].score).padStart(2, "0")), " " + name)
      return h.div(
        h.header(
          h.h1("Gate ", h.em("Rush")),
          h.button.attr("id", "toggle").on("click", () => {
            focus()
            return new Toggle()
          }).children(toggle)
        ),
        h.section(score("coral", "Coral"), h.div.attrs({ id: "status", "aria-live": "polite" }).children(status), score("mint", "Mint")),
        h.div.class("track").children(h.div.attr("id", "progress").style({ width: (100 * m.time / finish) + "%" })),
        h.viewport(screen, {
          label: "Gate Rush. Coral on the left, Mint on the right. Steer through the glowing gaps.",
          onMount: connect
        }),
        Keyboard(h, { onEmit: swapped => {
          if (surface?.input) Effect.runSync(surface.input.rebind({ bindings: bindings(swapped) }))
          focus()
        } })
      )
    }
  })
  yield* BrowserHost.run(Controls, {}, document.getElementById("ui")!)
}))
