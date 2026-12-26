/**
 * Little Current: one simulation, hosted by a worker thread and drawn by the page.
 *
 * The node holds the head of the shoal. Every fish behind it is a pure function of that head, so the page draws 96
 * of them from the match it already runs and nothing but input and confirmed commits crosses the port.
 */
import { Effect, Schema } from "effect"
import { Input, Message, Node } from "arcadekit"
import { Scalar } from "arcadekit/math"

/** The thread is the room. Both ends name the same match and sign with the same build. */
export const room = "little-current"
export const signature = "little-current/1"

export const Pad = Input.actions("Current", {
  Dive: Input.axis([Input.keys("ArrowUp", "ArrowDown"), Input.padAxis("LeftY")], { steps: 127 }),
  /** The page's dive buttons: which way one of them steers while it is down, and 0 once it is let go. */
  Steer: Input.choice({ by: Schema.Int }),
  Turn: Input.button(),
  Pause: Input.button()
})

export class Turned extends Message.make("Turned") {}

export interface Head {
  readonly x: number
  readonly y: number
  readonly direction: number
  readonly turns: number
  /** Ticks the shoal has actually swum. It is what the page counts, so pausing stops the count. */
  readonly steps: number
}

export class Shoal extends Node.Service<Shoal>()("Shoal", {
  make: Effect.fnUntraced(function*() {
    const head = yield* Node.state<Head>({ x: 330, y: 208, direction: 1, turns: 0, steps: 0 })
    /** Which way the on-screen buttons are steering, between their press and their release. */
    const steering = yield* Node.state(0)
    const running = yield* Node.state(true)

    yield* Node.connect(Node.pressed(Pad.Turn), Effect.fnUntraced(function*() {
      yield* head.update(at => ({ ...at, direction: -at.direction, turns: at.turns + 1 }))
      yield* Node.announce(new Turned())
    }))
    yield* Node.connect(Node.pressed(Pad.Pause), () => running.update(on => !on))
    yield* Node.connect(Node.pressed(Pad.Steer), ({ data }) => steering.set(Scalar.clamp(data.by, -1, 1)))
    yield* Node.process(Effect.gen(function*() {
      const [skipper] = yield* Node.players
      if (skipper === undefined || !(yield* running.get)) return
      const { Dive } = yield* Node.input(Pad, skipper), dive = (Dive + (yield* steering.get)) * 4
      yield* head.update(({ x, y, direction, turns, steps }) => ({
        x: Scalar.wrap(x + direction * 2, 0, 800), y: Scalar.clamp(y + dive, 60, 334), direction, turns, steps: steps + 1
      }))
    }))
    return { head: head.get, running: running.get }
  })
}) {}

export const ShoalGame = Node.simulation(Shoal, { input: [Pad], emits: [Turned] })

const count = 96
/** Where every fish is, from the head of the shoal. The page's view calls this; nothing sends it over the port. */
export function project(head: Head, reuse?: ArrayBuffer) {
  const bytes = (2 + count * 3) * 4
  const buffer = reuse?.byteLength === bytes ? reuse : new ArrayBuffer(bytes)
  const rows = new Float32Array(buffer)
  const { x, y, direction, turns, steps } = head
  rows[0] = direction
  rows[1] = turns
  for (let i = 0; i < count; i++) {
    const wave = Scalar.sin(steps / 12 + i)
    rows[2 + i * 3] = Scalar.wrap(x + 258 - i * 5.4 + 13 * wave, -20, 820)
    rows[3 + i * 3] = y + 18 * wave + Scalar.sin(7 * i) * (22 + 80 * Scalar.sin(i * .033))
    rows[4 + i * 3] = 4 + i % 6
  }
  return buffer
}
export function draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, buffer: ArrayBuffer) {
  const rows = new Float32Array(buffer)
  const sea = ctx.createLinearGradient(0, 0, 0, 400)
  sea.addColorStop(0, "#399eac")
  sea.addColorStop(1, "#082b4e")
  ctx.fillStyle = sea
  ctx.fillRect(0, 0, 800, 400)
  for (let i = 0; i < 13; i++) {
    const x = i * 75
    ctx.fillStyle = "#adfff510"
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x + 25, 0)
    ctx.lineTo(x - 93, 345)
    ctx.lineTo(x - 145, 345)
    ctx.fill()
  }
  for (let i = 0; i < 100; i++) {
    const x = i * 1237 % 820
    ctx.strokeStyle = i % 2 ? "#13676d" : "#0d485c"
    ctx.lineWidth = 7
    ctx.beginPath()
    ctx.moveTo(x, 400)
    ctx.quadraticCurveTo(x - 24, 366, x + 14, 387 - i * 139 % 82)
    ctx.stroke()
  }
  for (let j = 2; j < rows.length; j += 3) {
    const r = rows[j + 2]!
    ctx.save()
    ctx.translate(rows[j]!, rows[j + 1]!)
    ctx.scale(rows[0]!, 1)
    ctx.fillStyle = r > 7 ? "#ffac65" : r > 5 ? "#ffe8ad" : "#78dad4"
    ctx.beginPath()
    ctx.ellipse(0, 0, r * 1.5, r * .72, 0, 0, Math.PI * 2)
    ctx.moveTo(-r, 0)
    ctx.lineTo(-r * 2.2, -r * .84)
    ctx.lineTo(-r * 2.2, r * .84)
    ctx.fill()
    ctx.fillStyle = "#082b4e"
    ctx.beginPath()
    ctx.arc(r * .8, -1, 1.45, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
}
