/**
 * An online race with two lanes. Every member of the match drives one car.
 *
 * A car is keyed by its player, so nobody can move or dash for somebody else. The room decides which member a
 * connection plays, and `$.input` holds only that member's controls.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"

export const lanes = ["coral", "mint"] as const
const cooldown = 30

export class Dash extends Message.player("Dash") {}
export class Dashed extends Event.make("Dashed") {}
export class Tired extends Event.make("Tired") {}

export const Pad = Actions.actions("race", {
  move: Actions.axis([Actions.keys("KeyD", "KeyA"), Actions.padAxis("LeftX", { deadZone: 0.15 })], { steps: 127 })
})

export const Car = Scene.simulation({
  name: "Car",
  key: Player.Id,
  props: Schema.Struct({ lane: Schema.Literals(lanes) }),
  model: Schema.Struct({ x: Schema.Finite, ready: Schema.Int }),
  messages: [Dash],
  events: [Dashed, Tired],
  input: Pad
})
export const Track = Scene.simulation({ name: "Track" })

export const CarLogic = Car.logic({
  init: () => ({ x: 0, ready: 0 }),
  update: {
    Dash($) {
      if ($.model.ready > $.tick) return $.emit(new Tired())
      // The random jump is the same on every peer, because the stream is part of the replicated state.
      const jump = 6 + Math.floor($.random() * 3)
      return $.evolve({ x: x => x + jump, ready: $.tick + cooldown }).emit(new Dashed())
    }
  },
  step: $ => $.evolve({ x: x => x + $.input.move })
})

export const TrackLogic = Track.logic({
  children: ({ players }) => ({
    cars: players.map((key, slot) => Scene.child(CarLogic, { key, props: { lane: lanes[slot] ?? "mint" } }))
  })
})
