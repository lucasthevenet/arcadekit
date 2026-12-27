import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"

export const gems = [
  { x: 128, height: 28 },
  { x: 160, height: 48 },
  { x: 192, height: 28 }
]
export const finish = 304
const start = { x: 16, height: 0, vy: 0 }

export const Pad = Input.actions("Pad", {
  Jump: Input.button([Input.key("Space"), Input.click()])
})

export class GemRun extends Node.Service<GemRun>()("GemRun", {
  make: Effect.gen(function*() {
    const runner = yield* Node.state(start)
    const collected = yield* Node.state<readonly number[]>([])

    yield* Node.connect(Input.pressed(Pad.Jump), () =>
      runner.update(at => at.height === 0 ? { ...at, vy: 240 } : at))

    yield* Node.process(Effect.gen(function*() {
      const before = yield* runner.get
      if (before.x >= finish) {
        yield* runner.set(start)
        return yield* collected.set([])
      }

      const dt = yield* Node.delta
      const x = before.x + 120 * dt
      const height = Math.max(0, before.height + before.vy * dt)
      const vy = height > 0 ? before.vy - 600 * dt : 0
      yield* runner.set({ x, height, vy })

      const hit = gems.find(gem => Math.hypot(gem.x - x, gem.height - height) <= 8)
      if (hit) yield* collected.update(all => all.includes(hit.x) ? all : [...all, hit.x])
    }))

    return { runner: runner.get, collected: collected.get }
  })
}) {}

export const Game = Node.simulation(GemRun, { input: [Pad], players: 1 })

const you = Player.Id.make("0")

/** Play one lap that jumps on a tick, and keep what the game looks like after every tick. */
export function simulate(jumpTick: number) {
  const story = Effect.runSync(Story.simulate(Game, { roster: [you] }))
  const look = () => story.read(run => Effect.all({ runner: run.runner, collected: run.collected }))
  const frames = [look()]
  while (frames.at(-1)!.runner.x < finish) {
    story.hold(you, Pad.Jump, frames.length === jumpTick)
    story.tick()
    frames.push(look())
  }
  return frames
}
