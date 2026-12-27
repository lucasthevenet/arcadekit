/**
 * An online race with two lanes. Every member of the match drives one car.
 *
 * A car hears only its own player, so nobody can move or dash for somebody else. The room decides which member a
 * connection plays.
 */
import { Effect, Random } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

export const lanes = ["coral", "mint"] as const

export class Dashed extends Message.make("Dashed", { by: Player.Id }) {}
export class Tired extends Message.make("Tired", { by: Player.Id }) {}

export const Pad = Input.actions("Race", {
  Move: Input.axis({ steps: 127 }),
  Dash: Input.button()
})
export const PadKeys = Input.bind(Pad, {
  Move: [Input.keys("KeyD", "KeyA"), Input.padAxis("LeftX", { deadZone: 0.15 })],
  Dash: [Input.key("Space"), Input.pad("South")]
})

export class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const { id: player, slot } = yield* Player.Me, lane = lanes[slot] ?? "mint"
    const x = yield* Node.state(0)
    const cooldown = yield* Node.timer("0.5 seconds")

    yield* Node.connect(Input.pressed(Pad.Dash), Effect.fnUntraced(function*() {
      if ((yield* cooldown.left) > 0) return yield* Node.announce(new Tired({ by: player }))
      yield* cooldown.start()
      // The random jump is the same on every peer, because the stream is part of the replicated state.
      const jump = yield* Random.nextIntBetween(6, 8)
      yield* x.update(x => x + jump)
      yield* Node.announce(new Dashed({ by: player }))
    }))
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Pad)
      yield* x.update(x => x + Move)
    }))
    return { player, lane, x: x.get }
  })
}) {}

export class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const cars = yield* Player.each("Cars", Car)
    return { cars: cars.all }
  })
}) {}

export const TrackGame = Node.simulation(Track, { input: [Pad], emits: [Dashed, Tired] })
