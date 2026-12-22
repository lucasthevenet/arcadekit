import { Schema } from "effect"
import { Event, Message, Player, Scene } from "../../api/index.ts"
import { Sail } from "./controls.ts"

export class LapCompleted extends Event.make("LapCompleted", { lap: Schema.Int }) {}

/** The touch button for boost. Travels in the player's frame like any control. */
export class TapBoost extends Message.player("TapBoost") {}

export const Boat = Scene.simulation({
  name: "Boat",
  key: Player.Id,
  props: Schema.Struct({ lane: Schema.Int }),
  model: Schema.Struct({
    x: Schema.Finite, y: Schema.Finite, heading: Schema.Finite, speed: Schema.Finite,
    rounded: Schema.Int, boost: Schema.Int, bag: Schema.Boolean
  }),
  messages: [TapBoost],
  events: [LapCompleted],
  input: Sail,
  shares: ({ model }) => ({ x: model.x, y: model.y, speed: model.speed, rounded: model.rounded })
})
