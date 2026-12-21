import { Schema } from "effect"
import { Browser, Event, Message, Scene } from "../../api/index.ts"
import { Ui } from "./Ui.ts"

export class Chosen extends Event.make("Chosen", { item: Schema.String }) {}
export class Dismissed extends Event.make("Dismissed") {}
class Clicked extends Message.make("Clicked", { item: Schema.String }) {}

/** A list any seat can navigate. Title and Pause each place their own. */
export class Menu extends Scene.Local<Menu>()("Menu", {
  props: { items: Schema.Array(Schema.String) },
  model: { cursor: Schema.Int },
  messages: [Clicked],
  events: [Chosen, Dismissed]
}) {}

export const MenuLive = Menu.compose({ uses: [Scene.many(Ui)] }).logic({
  init: () => ({ cursor: 0 }),
  on: {
    Ui: {
      up: $ => $.evolve({ cursor: n => Math.max(0, n - 1) }),
      down: $ => $.evolve({ cursor: n => Math.min($.props.items.length - 1, n + 1) }),
      confirm: $ => $.emit(new Chosen({ item: $.props.items[$.model.cursor]! })),
      back: $ => $.emit(new Dismissed())
    }
  },
  update: {
    Clicked: ($, { item }) => $.emit(new Chosen({ item }))
  }
})

export const MenuScreen = Browser.view(MenuLive, (h, { cursor }) =>
  h.menu.children(h.props.items.map((item, i) =>
    h.button.key(item).class(i === cursor ? "selected" : "").on("click", new Clicked({ item })).children(item))))
