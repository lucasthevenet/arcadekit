import { Schema } from "effect"
import { Event, Message, Player, Scene } from "../../api/index.ts"

export const Item = Schema.Literals(["Fuel", "Anchor"])

export class UseItem extends Message.make("UseItem", { slot: Schema.Int }) {}
export class LapCompleted extends Event.make("LapCompleted", { lap: Schema.Int }) {}

export class Boat extends Scene.Simulation<Boat>()("Boat", {
  key: Player.Id,
  props: { lane: Schema.Int },
  model: {
    x: Schema.Finite,
    y: Schema.Finite,
    heading: Schema.Finite,
    speed: Schema.Finite,
    fuel: Schema.Finite,
    lap: Schema.Int,
    buoy: Schema.Int,
    items: Schema.Array(Item),
    inventoryOpen: Schema.Boolean
  },
  shares: ["x", "y", "speed", "lap", "items"],
  messages: [UseItem],
  receives: ["UseItem"],
  events: [LapCompleted]
}) {}
