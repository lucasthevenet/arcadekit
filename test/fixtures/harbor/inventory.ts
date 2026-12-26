import { Effect } from "effect"
import { Node, type Player } from "arcadekit"
import { Sail, Ui } from "./controls.ts"

export const items = ["Turbo", "Anchor"] as const
export type Item = typeof items[number]

/** A child of one boat. It holds back the actions of that boat's player and of nobody else. */
export class Inventory extends Node.Service<Inventory>()("Inventory", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    yield* Node.capture([Ui, Sail.Steer], player)
    const index = yield* Node.state(0)
    const used = yield* Node.signal<Item>()
    yield* Node.connect(Node.pressed(Ui.Up, player), () => index.update(i => (i + items.length - 1) % items.length))
    yield* Node.connect(Node.pressed(Ui.Down, player), () => index.update(i => (i + 1) % items.length))
    yield* Node.connect(Node.pressed(Ui.Confirm, player), Effect.fnUntraced(function*() {
      yield* used.emit(items[yield* index.get] ?? "Anchor")
      yield* Node.free
    }))
    yield* Node.connect(Node.pressed(Ui.Back, player), () => Node.free)
    return { index: index.get, used }
  })
}) {}
