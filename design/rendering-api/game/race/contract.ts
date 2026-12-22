import { Schema } from "effect"
import { Event, Player, Scene } from "../../api/index.ts"

export class RaceOver extends Event.make("RaceOver", { winner: Player.Id }) {}

export const Race = Scene.simulation({
  name: "Race",
  props: Schema.Struct({ laps: Schema.Int }),
  model: Schema.Struct({ phase: Schema.Literals(["Start", "Racing", "Over"]) }),
  events: [RaceOver]
})
