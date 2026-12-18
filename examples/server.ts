import { Schema } from "effect"
import { Action, Event, Simulation, Input, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

const paddle = Schema.Struct({ y: Schema.Int, target: Schema.Int, last: Schema.Int, score: Schema.Int })
const fresh = () => ({ y: 200, target: 200, last: -100, score: 0 })
const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(n, limit))
export const human = (tick: number, last: number) => tick - last < 24

export class Served extends Event.make("Served", { slot: Schema.Int }) {}
export class Serve extends Action.player("Serve", { events: [Served] }) {}

export const Court = Scene.define({
  name: "RallyBay", clock: Tick.fixed(30),
  model: Schema.Struct({
    coral: paddle, blue: paddle, playing: Schema.Boolean, serveAt: Schema.Int,
    x: Schema.Int, y: Schema.Int, dx: Schema.Int, dy: Schema.Int, rally: Schema.Int
  }),
  actions: [Serve],
  input: {
    coral: Input.axis(), blue: Input.axis(), left: Input.button(), right: Input.button()
  }
}).logic({
  init: () => ({
    coral: fresh(), blue: fresh(), playing: false, serveAt: 0, x: 400, y: 200, dx: 0, dy: 0, rally: 0
  }),
  decide: {
    Serve: ({ model, player }) => model.playing ? [] : [new Served({ slot: player.slot })]
  },
  evolve: {
    Served: (m, { slot }, { tick }) => ({
      ...m, playing: true, serveAt: tick + 10, x: 400, y: 200, dx: 0, dy: 0, rally: 0,
      // The first serve can reach the host before a movement sample.
      coral: { ...m.coral, score: 0, last: slot === 0 ? tick : m.coral.last },
      blue: { ...m.blue, score: 0, last: slot === 1 ? tick : m.blue.last }
    })
  },
  step($) {
    const { tick, model: m, input } = $
    function move(p: typeof paddle.Type, active: boolean, axis: number) {
      const last = active ? tick : p.last
      const target = active ? 200 + Math.round(axis * 152) : p.target
      const live = human(tick, last)
      const goal = live ? target : 200 + clamp(m.y - 200, 152)
      return { ...p, last, target, y: p.y + clamp(goal - p.y, live ? 20 : 7) }
    }
    const coral = move(m.coral, input.left, input.coral)
    const blue = move(m.blue, input.right, input.blue)
    if (!human(tick, coral.last) && !human(tick, blue.last)) {
      return { ...m, coral: fresh(), blue: fresh(), playing: false, x: 400, y: 200, dx: 0, dy: 0, rally: 0 }
    }
    if (!m.playing) return { ...m, coral, blue, x: 400, y: 200, dx: 0, dy: 0, rally: 0 }
    if (tick < m.serveAt) return { ...m, coral, blue }
    if (tick === m.serveAt) {
      const dx = (coral.score + blue.score) % 2 ? -12 : 12
      const dy = Math.round($.random() * 6) + 3
      return { ...m, coral, blue, dx, dy: $.random() < .5 ? dy : -dy }
    }
    let { dx, dy, rally } = m
    let x = m.x + dx, y = m.y + dy
    if (y < 10 || y > 390) {
      y = y < 10 ? 20 - y : 780 - y
      dy = -dy
    }
    const left = dx < 0
    const offset = y - (left ? coral.y : blue.y)
    if (Math.abs(offset) <= 55 && (left ? m.x > 58 && x <= 58 : m.x < 742 && x >= 742)) {
      x = left ? 58 : 742
      dx = (left ? 1 : -1) * Math.min(22, Math.abs(dx) + 1)
      dy = clamp(Math.round(offset / 4) + Math.sign(dy) * 2, 14)
      rally++
    }
    if (x < 0 || x > 800) {
      const scorer = left ? blue : coral
      scorer.score++
      return { coral, blue, playing: scorer.score < 5, serveAt: tick + 30, x: 400, y: 200, dx: 0, dy: 0, rally: 0 }
    }
    return { ...m, coral, blue, x, y, dx, dy, rally }
  }
})

export const Rally = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(Court), {
  maxPlayers: 2, build: "rally-1",
  input: { aim: Input.axis(), active: Input.button() },
  // The model holds a target briefly, then hands an idle paddle to the computer.
  predict: () => ({}),
  controls: ({ seats: [coral, blue] }) => ({
    coral: coral!.aim, blue: blue?.aim ?? 0, left: coral!.active, right: blue?.active ?? false
  })
}), ["coral", "blue"])
export type Player = typeof Rally.players[number]
export type State = Scene.State<typeof Court.spec>
