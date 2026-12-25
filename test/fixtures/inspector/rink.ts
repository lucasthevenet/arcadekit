/** One skater whose place the arrow keys decide, so every tick and every pixel of it is known in advance. */
import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"

export const Pad = Input.actions("Rink", { Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight")]) })

export class Rink extends Node.Service<Rink>()("Rink", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(160)
    yield* Node.process(Effect.gen(function*() {
      const { Steer } = yield* Node.input(Pad, Player.Id.make("0")), dt = yield* Node.delta
      yield* x.update(at => Math.max(8, Math.min(312, at + Steer * 120 * dt)))
    }))
    return { x: x.get }
  })
}) {}

export const RinkGame = Node.simulation(Rink, { input: [Pad] })

export const RinkView = Browser.game(RinkGame, Canvas.node(Rink, { size: [320, 180] }, h =>
  h.circle("skater", { x: h.lerp(rink => rink.x), y: 90, radius: 8, fill: "#137c72" })))
