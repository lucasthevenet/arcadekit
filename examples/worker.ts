import { Schema } from "effect"
import { Action, Event, Input, Scene, Tick } from "arcadekit"
import { Scalar } from "arcadekit/math"

export class Turned extends Event.make("Turned") {}
export class Turn extends Action.make("Turn", { events: [Turned] }) {}
export const Current = Scene.define({
  name: "LittleCurrent", clock: Tick.fixed(30), input: { dive: Input.axis() }, actions: [Turn],
  model: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, direction: Schema.Int, turns: Schema.Int })
}).logic({
  init: () => ({ x: 330, y: 208, direction: 1, turns: 0 }),
  decide: { Turn: () => [new Turned()] },
  evolve: { Turned: m => ({ ...m, direction: -m.direction, turns: m.turns + 1 }) },
  step: $ => $.evolve({
    x: x => Scalar.wrap(x + $.model.direction * 2, 0, 800),
    y: y => Scalar.clamp(y + $.input.dive * 4, 60, 334)
  })
})

type State = Scene.State<typeof Current.spec>
const count = 96
export function project(state: State, reuse?: ArrayBuffer) {
  const bytes = (2 + count * 3) * 4
  const buffer = reuse?.byteLength === bytes ? reuse : new ArrayBuffer(bytes)
  const rows = new Float32Array(buffer)
  const { x, y, direction, turns } = state.model
  rows[0] = direction
  rows[1] = turns
  for (let i = 0; i < count; i++) {
    const wave = Scalar.sin(state.tick / 12 + i)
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
