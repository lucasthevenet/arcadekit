import { Schema } from "effect"
import { Event, Scene } from "../../api/index.ts"
import { Sail } from "../boat/controls.ts"
import { Ui } from "../controls.ts"

export const Item = Schema.Literals(["Turbo", "Anchor"])

export class Used extends Event.make("Used", { item: Item }) {}
export class Closed extends Event.make("Closed") {}

/** Child of one boat, so it belongs to that boat's player and captures only that player's actions. */
export const Inventory = Scene.simulation({
  name: "Inventory",
  model: Schema.Struct({ index: Schema.Int }),
  events: [Used, Closed],
  input: Ui,
  captures: [Ui, Sail.steer]
})
