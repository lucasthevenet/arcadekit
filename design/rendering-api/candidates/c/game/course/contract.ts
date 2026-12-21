import { Schema } from "effect"
import { Event, Message, Player, Scene } from "../../api/index.ts"

export class Finish extends Message.make("Finish", { input: { player: Player.Id } }) {}
export class AllHome extends Event.make("AllHome", { order: Schema.Array(Player.Id) }) {}

export const Course = Scene.define({
  name: "Course",
  props: Schema.Struct({ laps: Schema.Int, boats: Schema.Int }),
  model: Schema.Struct({
    laps: Schema.Int,
    buoys: Schema.Array(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
    home: Schema.Array(Player.Id)
  }),
  messages: [Finish],
  events: [AllHome]
})
