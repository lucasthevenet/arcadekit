/** What the cases have in common: the games, which know nothing of sound. */
import { Effect, Schema } from "effect"
import { Input, Message, Mode, Node, Node2D } from "arcadekit"
import { Asset } from "arcadekit/assets"

export const Pad = Input.actions("Race", { Boost: Input.button() })
export const Keys = Input.actions("Menu", { Menu: Input.button() })
export const PadKeys = Input.bind(Pad, { Boost: [Input.key("Space")] })
export const MenuKeys = Input.bind(Keys, { Menu: [Input.key("Escape")] })
export class Boosted extends Message.make("Boosted") {}
export class Finished extends Message.make("Finished") {}
export class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    const charges = yield* Node.state(3)
    yield* Node.connect(Input.pressed(Pad.Boost), Effect.fn(function*() {
      if ((yield* charges.get) === 0) return
      yield* charges.update(n => n - 1)
      yield* Node.announce(new Boosted())
    }))
    yield* Node.after("30 seconds", Node.announce(new Finished()))
  })
}) {}
export const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Boosted, Finished], players: 1 })

export class Exploded extends Message.make("Exploded", { x: Schema.Finite, y: Schema.Finite }) {}
export class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.process(place.update(({ x, y }) => ({ x: x + 3, y, angle: 0 })))
    yield* Node.after("9 seconds", Effect.gen(function*() {
      yield* Node.announce(new Exploded(yield* place.get))
      yield* Node.free
    }))
    return { thrust: Effect.map(place.get, ({ x }) => Math.min(1, x / 300)) }
  })
}) {}
class Sky extends Node.Service<Sky>()("Sky", { make: Drone.add("Drone") }) {}
export const SkyGame = Node.simulation(Sky, { emits: [Exploded] })

export const boost = Asset.sound("/boost.ogg"), finish = Asset.sound("/finish.ogg"), hum = Asset.sound("/hum.ogg"), boom = Asset.sound("/boom.ogg")
export const calm = Asset.sound("/calm.ogg"), chase = Asset.sound("/chase.ogg"), hall = Asset.sound("/hall.wav")
export { Mode }
