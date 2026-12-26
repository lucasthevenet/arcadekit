import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"

export const Pad = Input.actions("Rink", {
  Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight")])
})
export const you = Player.Id.make("0")

export class Rink extends Node.Service<Rink>()("Rink", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(160)
    yield* Node.process(Effect.gen(function*() {
      const { Steer } = yield* Node.input(Pad, you)
      const dt = yield* Node.delta
      yield* x.update(x => Math.max(8, Math.min(312, x + Steer * 120 * dt)))
    }))
    return { x: x.get }
  })
}) {}

export const RinkGame = Node.simulation(Rink, { input: [Pad] })
