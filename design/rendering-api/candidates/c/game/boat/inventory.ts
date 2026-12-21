import { Schema } from "effect"
import { Browser, Event, Message, Scene } from "../../api/index.ts"
import { Ui } from "../menu/controls.ts"
import { Drive, Item } from "./contract.ts"

export class Use extends Message.player("Use", { input: { slot: Schema.Int } }) {}
export class Used extends Event.make("Used", { slot: Schema.Int }) {}

export const Inventory = Scene.define({
  name: "Inventory",
  props: Schema.Struct({ items: Schema.Array(Item) }),
  model: Schema.Struct({ cursor: Schema.Int }),
  messages: [Use],
  events: [Used],
  input: Ui
})

/** It lives inside a boat, so it only sees and only captures that boat's player. */
export const InventoryLogic = Inventory.logic({
  init: () => ({ cursor: 0 }),
  captures: [Ui, Drive.steer],
  press: {
    up: $ => $.evolve({ cursor: n => Math.max(0, n - 1) }),
    down: $ => $.evolve({ cursor: n => Math.min($.props.items.length - 1, n + 1) }),
    confirm: $ => $.emit(new Used({ slot: $.model.cursor }))
  },
  update: { Use: ($, { slot }) => $.emit(new Used({ slot })) }
})

export const InventoryView = Browser.scene(InventoryLogic).make({
  view: (h, model) => h.el("ul", h.props.items.map((item, slot) =>
    h.el("li").attr("aria-selected", String(slot === model.cursor)).on("click", new Use({ slot })).children(item)))
})
