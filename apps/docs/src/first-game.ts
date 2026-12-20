import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

export const gems = [
  { x: 128, height: 28 },
  { x: 160, height: 48 },
  { x: 192, height: 28 }
]
export const finish = 304
const start = { x: 16, height: 0, vy: 0, collected: [] }

export const Run = Scene.define({
  name: "Gem Run",
  clock: Tick.fixed(60),
  input: Input.layout({ jump: Input.button() }),
  model: Schema.Struct({
    x: Schema.Finite,
    height: Schema.Finite,
    vy: Schema.Finite,
    collected: Schema.Array(Schema.Int)
  })
}).logic({
  init: () => start,
  step({ model, input, dt }) {
    if (model.x >= finish) return start

    const x = model.x + 120 * dt
    let vy = model.vy - 600 * dt
    if (model.height === 0) vy = input.jump ? 240 : 0
    const height = Math.max(0, model.height + vy * dt)
    const hit = gems.find(g => Math.hypot(g.x - x, g.height - height) <= 8)
    const collected = hit && !model.collected.includes(hit.x)
      ? [...model.collected, hit.x]
      : model.collected

    return { x, height, vy, collected }
  }
})

export function simulate(jumpTick: number) {
  let state = Run.initial({})
  const frames = [state]
  while (state.model.x < finish) {
    const jump = state.tick + 1 === jumpTick
    state = Run.step(state, { input: { jump } }).state
    frames.push(state)
  }
  return frames
}
