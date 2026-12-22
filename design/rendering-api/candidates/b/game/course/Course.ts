import { Schema } from "effect"
import { Event, Message, Player, Scene } from "../../api/index.ts"

export const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })

export class Finish extends Message.make("Finish", { player: Player.Id }) {}
export class AllFinished extends Event.make("AllFinished", { winner: Player.Id }) {}

export class Course extends Scene.Simulation<Course>()("Course", {
  props: { laps: Schema.Int },
  model: { buoys: Schema.Array(Point), laps: Schema.Int, finished: Schema.Array(Player.Id) },
  shares: ["buoys", "laps", "finished"],
  messages: [Finish],
  receives: ["Finish"],
  events: [AllFinished]
}) {}
