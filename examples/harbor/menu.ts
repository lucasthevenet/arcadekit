import { Schema } from "effect"
import { Event, Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Ui } from "./controls.ts"

export class Chosen extends Event.make("Chosen", { item: Schema.String, seat: Schema.Int }) {}

/** Reusable list. Whoever places it says what the items are and what choosing one means. */
export const Menu = Scene.local({
  name: "Menu",
  props: Schema.Struct({ items: Schema.Array(Schema.String) }),
  model: Schema.Struct({ index: Schema.Int }),
  events: [Chosen],
  input: { up: Ui.up, down: Ui.down, confirm: Ui.confirm }
})

export const MenuLogic = Menu.logic({
  init: () => ({ index: 0 }),
  press: {
    up: $ => $.evolve({ index: i => Math.max(0, i - 1) }),
    down: $ => $.evolve({ index: i => Math.min($.props.items.length - 1, i + 1) }),
    confirm: $ => {
      const item = $.props.items[$.model.index]
      return item === undefined ? $ : $.emit(new Chosen({ item, seat: $.seat }))
    }
  }
})

export const MenuView = Browser.scene(MenuLogic).make({
  view: (h, model) =>
    h.ul.attrs({ class: "menu" }).children(
      ...h.props.items.map((item, i) =>
        h.li.key(item).attrs({ "data-item": item, "data-at": i === model.index ? "on" : "off" })
          .children(i === model.index ? `> ${item}` : item))
    )
})
