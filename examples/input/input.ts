import { Schema } from "effect"
import { Message, Event, Input, Scene, Tick } from "arcadekit"

// Each lane has the same contract, independent of who is holding a controller.
export const seats = Input.seats(["coral", "mint"], Input.layout({
  move: Input.axis(), touching: Input.button(), target: Input.axis()
}))
export const gates = [-0.45, 0.32, 0.7, -0.2, -0.72, 0.52, 0, -0.5, 0.73, 0.34, -0.6, 0.1]
export const period = 90
export const finish = gates.length * period
export const halfGap = 0.24
const Vehicle = Schema.Struct({ x: Schema.Finite, score: Schema.Int })
const start = { x: 0, score: 0 }
const initial = { time: 0, running: false, coral: start, mint: start }

class Toggled extends Event.make("Toggled") {}
export class Toggle extends Message.make("Toggle") {}

export const Rush = Scene.define({
  name: "GateRush", clock: Tick.fixed(60),
  input: Input.layout({ ...seats.layout.controls, drag: Input.button(), cursor: Input.axis() }),
  model: Schema.Struct({ time: Schema.Int, running: Schema.Boolean, coral: Vehicle, mint: Vehicle }),
  messages: [Toggle],
  events: [Toggled]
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
