import { Schema } from "effect"
import { Event, Player, Scene, Tick } from "../../api/index.ts"

export class RaceOver extends Event.make("RaceOver", { order: Schema.Array(Player.Id) }) {}

export const Race = Scene.define({
  name: "Race",
  clock: Tick.fixed(60),
  props: Schema.Struct({ laps: Schema.Int }),
  model: Schema.Struct({ started: Schema.Boolean }),
  events: [RaceOver]
})
