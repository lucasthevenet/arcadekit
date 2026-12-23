import { Effect, Schema } from "effect"
import { Input, Player, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"

export const gems = [
  { x: 128, height: 28 },
  { x: 160, height: 48 },
  { x: 192, height: 28 }
]
export const finish = 304
const start = { x: 16, height: 0, vy: 0, collected: [] }

export const Pad = Input.actions("pad", {
  jump: Input.button([Input.key("Space"), Input.press()])
})

export const Run = Scene.simulation({
  name: "GemRun",
  input: { jump: Pad.jump },
  model: Schema.Struct({
    x: Schema.Finite,
    height: Schema.Finite,
    vy: Schema.Finite,
    collected: Schema.Array(Schema.Int)
  })
})

export const RunLogic = Run.logic({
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

const you = Player.Id.make("0")

/** Play one lap that jumps on a tick, and keep the runner's model after every tick. */
export function simulate(jumpTick: number) {
  const story = Effect.runSync(Story.simulate(RunLogic, { roster: [you] }))
  const frames = [story.model(Run)!]
  while (frames.at(-1)!.x < finish) {
    story.hold(you, Pad.jump, frames.length === jumpTick)
    story.tick()
    frames.push(story.model(Run)!)
  }
  return frames
}
