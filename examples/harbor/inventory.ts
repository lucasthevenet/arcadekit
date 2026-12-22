import { Schema } from "effect"
import { Event, Scene } from "arcadekit"
import { Sail, Ui } from "./controls.ts"

export const Item = Schema.Literals(["Turbo", "Anchor"])

export class Used extends Event.make("Used", { item: Item }) {}
export class Closed extends Event.make("Closed", {}) {}

/** Child of one boat, so it belongs to that boat's player and captures only that player's actions. */
export const Inventory = Scene.simulation({
  name: "Inventory",
  model: Schema.Struct({ index: Schema.Int }),
  events: [Used, Closed],
  input: Ui,
  captures: [Ui, Sail.steer]
})

const items = Item.literals

export const InventoryLogic = Inventory.logic({
  init: () => ({ index: 0 }),
  press: {
    up: $ => $.evolve({ index: i => (i + items.length - 1) % items.length }),
    down: $ => $.evolve({ index: i => (i + 1) % items.length }),
    confirm: $ => $.emit(new Used({ item: items[$.model.index] ?? "Anchor" })),
    back: $ => $.emit(new Closed())
  }
})
