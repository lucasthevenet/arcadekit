import { Schema } from "effect"
import { Browser, Event, Player, Scene } from "../../api/index.ts"
import { Ui } from "../controls.ts"

export class Chosen extends Event.make("Chosen", { item: Schema.String, seat: Player.Seat }) {}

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
  view: (h, model) => h.ul(...h.props.items.map((item, i) =>
    h.li.key(item).children(i === model.index ? `▸ ${item}` : item)))
})
