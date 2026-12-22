import { Schema } from "effect"
import { Event, Message, Scene } from "../../api/index.ts"
import { Ui } from "../menu/Ui.ts"
import { Boat, UseItem } from "./Boat.ts"
import { Helm } from "./Helm.ts"

export class PickSlot extends Message.player("PickSlot", { slot: Schema.Int }) {}
export class Dismissed extends Event.make("Dismissed") {}

export class Inventory extends Scene.Simulation<Inventory>()("Inventory", {
  model: { slot: Schema.Int },
  messages: [PickSlot],
  events: [Dismissed]
}) {}

export const InventoryLive = Inventory.compose({
  uses: [Boat, Ui],
  captures: [Ui, Helm.steer]
}).logic({
  init: () => ({ slot: 0 }),
  on: {
    Ui: {
      up: $ => $.evolve({ slot: slot => Math.max(0, slot - 1) }),
      down: $ => $.evolve({ slot: slot => Math.min($.read(Boat).items.length - 1, slot + 1) }),
      confirm: $ => $.send(Boat, new UseItem({ slot: $.model.slot })).emit(new Dismissed()),
      back: $ => $.emit(new Dismissed())
    }
  },
  update: {
    PickSlot: ($, { slot }) => $.send(Boat, new UseItem({ slot })).emit(new Dismissed())
  }
})
