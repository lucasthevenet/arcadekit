import { Effect, Schema } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"

/** The mill turns on its own. */
class Mill extends Node.Service<Mill>()("LanternHill", {
  make: Effect.fnUntraced(function*() {
    const angle = yield* Node.state(0), dt = yield* Node.delta
    yield* Node.process(angle.update(at => at + dt * .7))
    return { angle: angle.get }
  })
}) {}
const MillGame = Node.simulation(Mill)

export const Controls = Input.actions("Hillside", {
  Sunset: Input.button(),
  Zoom: Input.choice({ distance: Schema.Finite })
})

/**
 * The lighting. It only changes what the renderer does, so it belongs to this machine and not to the mill: a node of the
 * page holds it, beside the session the mill turns in.
 */
export class Hillside extends Node.Service<Hillside>()("Hillside", {
  make: Effect.fnUntraced(function*() {
    const mill = yield* Session.add("Mill", Session.local(MillGame))
    const night = yield* Node.state(false)
    const distance = yield* Node.state(8)
    yield* Node.connect(Seat.anyone.pressed(Controls.Sunset), () => night.update(on => !on))
    yield* Node.connect(Seat.anyone.pressed(Controls.Zoom), ({ data }) => distance.set(data.distance))
    return { mill, night: night.get, distance: distance.get }
  })
}) {}
