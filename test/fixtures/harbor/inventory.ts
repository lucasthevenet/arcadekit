import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Sail, Ui } from "./controls.ts"

export const Item = Schema.Literals(["Turbo", "Anchor"])

export class Used extends Message.make("Used", { item: Item }) {}
export class Closed extends Message.make("Closed", {}) {}

/** Child of one boat, so it belongs to that boat's player and captures only that player's actions. */
export const Inventory = Scene.simulation({
  name: "Inventory",
  model: Schema.Struct({ index: Schema.Int }),
  emits: [Used, Closed],
  input: Ui,
  captures: [Ui, Sail.Steer]
})

const items = Item.literals

export const InventoryLogic = Inventory.logic({
  init: () => ({ index: 0 }),
  on: {
    Up: $ => $.evolve({ index: i => (i + items.length - 1) % items.length }),
    Down: $ => $.evolve({ index: i => (i + 1) % items.length }),
    Confirm: $ => $.emit(new Used({ item: items[$.model.index] ?? "Anchor" })),
    Back: $ => $.emit(new Closed())
  }
})
