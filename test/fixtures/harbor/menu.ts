import { Effect } from "effect"
import { type Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Ui } from "./controls.ts"

/** A list to choose from. Whoever adds it says what the items are and what choosing one means. */
export class Menu extends Node.Service<Menu>()("Menu", {
  make: Effect.fnUntraced(function*({ items, only }: {
    readonly items: readonly string[]
    /** The one seat that may use it. Without one everybody may. */
    readonly only?: Seat.Id
  }) {
    const index = yield* Node.state(0)
    const chosen = yield* Node.signal<{ readonly item: string; readonly seat: Seat.Id }>()
    const on = <Id extends string, R>(
      action: Input.Action<Id, Input.Button>, run: (seat: Seat.Id) => Effect.Effect<void, never, R>
    ) => only === undefined
      ? Node.connect(Seat.anyone.pressed(action), ({ by }) => run(by))
      : Node.connect(Seat.of(only).pressed(action), () => run(only))
    yield* on(Ui.Up, () => index.update(i => Math.max(0, i - 1)))
    yield* on(Ui.Down, () => index.update(i => Math.min(items.length - 1, i + 1)))
    yield* on(Ui.Confirm, Effect.fnUntraced(function*(seat) {
      const item = items[yield* index.get]
      if (item !== undefined) yield* chosen.emit({ item, seat })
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
