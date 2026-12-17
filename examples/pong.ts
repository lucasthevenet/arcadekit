import { Schema } from "effect"
import { Action, Event, Game, Scene, Session, Tick } from "arcadekit"

class Turned extends Event.make("Turned") {}
export class Turn extends Action.player("Turn", { events: [Turned] }) {}
const serve = { x: 400, y: 180, dx: 5, dy: 3 }

export const PongSimulation = Scene.define({
  name: "LumenCourt", clock: Tick.fixed(60), actions: [Turn],
  model: Schema.Struct({
    x: Schema.Finite, y: Schema.Finite, dx: Schema.Finite, dy: Schema.Finite,
    left: Schema.Finite, right: Schema.Finite, direction: Schema.Int, you: Schema.Int, cpu: Schema.Int
  })
}).logic({
  init: () => ({ ...serve, left: 180, right: 180, direction: 1, you: 0, cpu: 0 }),
  decide: { Turn: () => [new Turned()] },
  evolve: { Turned: m => ({ ...m, direction: -m.direction }) },
  step: $ => {
    const m = $.model
    const clamp = (v: number) => Math.max(52, Math.min(308, v))
    const left = clamp(m.left + m.direction * 4)
    const direction = left === 52 ? 1 : left === 308 ? -1 : m.direction
    const right = clamp(m.right + Math.max(-2.6, Math.min(2.6, m.y - m.right)))
    const x = m.x + m.dx, y = m.y + m.dy
    let dx = m.dx, dy = y < 12 || y > 348 ? -m.dy : m.dy
    if (m.x > 60 && x <= 60 && Math.abs(y - left) <= 53) {
      dx = 6
      dy = (y - left) / 10
    }
    if (m.x < 740 && x >= 740 && Math.abs(y - right) <= 53) {
      dx = -6
      dy = (y - right) / 10
    }
    const moved = { ...m, left, right, direction, x, y, dx, dy }
    return x < 0 || x > 800
      ? { ...moved, ...serve, dx: x < 0 ? 5 : -5, you: m.you + Number(x > 800), cpu: m.cpu + Number(x < 0) }
      : moved
  }
})

export type Court = Session.Managed<Session.Session<typeof PongSimulation.spec>>
export const Pong = <E, R>(PongView: Game.View<Court, E, R>) =>
  Game.play(PongView, Session.start(PongSimulation, {}))
