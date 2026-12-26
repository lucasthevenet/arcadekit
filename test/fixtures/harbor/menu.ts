import { Effect } from "effect"
import { type Input, Node, type Player } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Ui } from "./controls.ts"

/** A list to choose from. Whoever adds it says what the items are and what choosing one means. */
export class Menu extends Node.Service<Menu>()("Menu", {
  make: Effect.fnUntraced(function*({ items, only }: {
    readonly items: readonly string[]
    /** The one player who may use it. Without one everybody may. */
    readonly only?: Player.Id
  }) {
    const index = yield* Node.state(0)
    const chosen = yield* Node.signal<{ readonly item: string; readonly player: Player.Id }>()
    const on = <Id extends string, R>(
      action: Input.Action<Id, Input.Button>, run: (player: Player.Id) => Effect.Effect<void, never, R>
    ) => only === undefined
      ? Node.connect(Node.pressed(action), ({ player }) => run(player))
      : Node.connect(Node.pressed(action, only), () => run(only))
    yield* on(Ui.Up, () => index.update(i => Math.max(0, i - 1)))
    yield* on(Ui.Down, () => index.update(i => Math.min(items.length - 1, i + 1)))
    yield* on(Ui.Confirm, Effect.fnUntraced(function*(player) {
      const item = items[yield* index.get]
      if (item !== undefined) yield* chosen.emit({ item, player })
    }))
    return { items, index: index.get, chosen }
  })
}) {}

export const MenuView = Browser.node(Menu, (h, { items, index }) =>
  Effect.map(index, at =>
    h.ul.attrs({ class: "menu" }).children(
      ...items.map((item, i) =>
        h.li.key(item).attrs({ "data-item": item, "data-at": i === at ? "on" : "off" })
          .children(i === at ? `> ${item}` : item))
    )))
