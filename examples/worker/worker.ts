/**
 * Little Current: one simulation, hosted by a worker thread and drawn by the page.
 *
 * The scene holds the head of the shoal. Every fish behind it is a pure function of that head, so the page draws 96
 * of them from the model it already has and nothing but input and confirmed commits crosses the port.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Scene } from "arcadekit"
import { Scalar } from "arcadekit/math"

/** The thread is the room. Both ends name the same match and sign with the same build. */
export const room = "little-current"
export const signature = "little-current/1"

export class Turned extends Event.make("Turned") {}
export class Turn extends Message.player("Turn") {}
export class Pause extends Message.player("Pause") {}
export class Dive extends Message.player("Dive", { input: { by: Schema.Int } }) {}

export const Pad = Actions.actions("current", {
  dive: Actions.axis([Actions.keys("ArrowUp", "ArrowDown"), Actions.padAxis("LeftY")], { steps: 127 })
})

const shoal = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  direction: Schema.Int,
  turns: Schema.Int,
  /** Ticks the shoal has actually swum. It is what the page counts, so pausing stops the count. */
  steps: Schema.Int,
  /** Which way the on-screen buttons are steering, between their press and their release. */
  steering: Schema.Int,
  running: Schema.Boolean
})
export type Model = typeof shoal.Type

export const Current = Scene.simulation({
  name: "LittleCurrent",
  model: shoal,
  messages: [Turn, Pause, Dive],
  events: [Turned],
  input: { dive: Pad.dive },
  shares: ({ model }) => model
})

export const CurrentLogic = Current.logic({
  init: () => ({ x: 330, y: 208, direction: 1, turns: 0, steps: 0, steering: 0, running: true }),
  update: {
    Turn: $ => $.evolve({ direction: d => -d, turns: n => n + 1 }).emit(new Turned()),
    Pause: $ => $.evolve({ running: on => !on }),
    Dive: ($, { by }) => $.evolve({ steering: Scalar.clamp(by, -1, 1) })
  },
  step: $ => $.model.running
    ? $.evolve({
      x: x => Scalar.wrap(x + $.model.direction * 2, 0, 800),
      y: y => Scalar.clamp(y + ($.input.dive + $.model.steering) * 4, 60, 334),
      steps: n => n + 1
    })
    : $
})

const count = 96
/** Where every fish is, from the head of the shoal. The page's view calls this; nothing sends it over the port. */
export function project(model: Model, reuse?: ArrayBuffer) {
  const bytes = (2 + count * 3) * 4
  const buffer = reuse?.byteLength === bytes ? reuse : new ArrayBuffer(bytes)
  const rows = new Float32Array(buffer)
  const { x, y, direction, turns, steps } = model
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
