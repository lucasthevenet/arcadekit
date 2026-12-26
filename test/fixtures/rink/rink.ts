/** One skater whose place the arrow keys decide, so a recording made in one engine is easy to check in another. */
import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"

export const Pad = Input.actions("Rink", {
  Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight")])
})

export class Rink extends Node.Service<Rink>()("Rink", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(160)
    yield* Node.process(Effect.gen(function*() {
      const { Steer } = yield* Node.input(Pad, Player.Id.make("0")), dt = yield* Node.delta
      yield* x.update(x => Math.max(8, Math.min(312, x + Steer * 120 * dt)))
    }))
    return { x: x.get }
  })
}) {}

export const RinkGame = Node.simulation(Rink, { input: [Pad] })

class Skater extends Node.Service<Skater>()("Skater", {
  make: (rink: Node.Observed<typeof Rink>) =>
    Draw2D.Circle.add("Body", { x: Node.between(rink.x), y: 90, radius: 8, fill: "#137c72" })
}) {}
export const RinkView = Browser.game(RinkGame, Skater, { size: [320, 180] })
