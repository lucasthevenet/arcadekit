import { Effect } from "effect"
import { Input, Node } from "arcadekit"
import { Sail, Ui } from "./controls.ts"

export const items = ["Turbo", "Anchor"] as const
export type Item = typeof items[number]

/** A child of one boat. It belongs to the player of that boat, so it holds back theirs and nobody else's. */
export class Inventory extends Node.Service<Inventory>()("Inventory", {
  make: Effect.gen(function*() {
    yield* Input.capture([Ui, Sail.Steer])
    const index = yield* Node.state(0)
    const used = yield* Node.signal<Item>()
    yield* Node.connect(Input.pressed(Ui.Up), () => index.update(i => (i + items.length - 1) % items.length))
    yield* Node.connect(Input.pressed(Ui.Down), () => index.update(i => (i + 1) % items.length))
    yield* Node.connect(Input.pressed(Ui.Confirm), Effect.fnUntraced(function*() {
      yield* used.emit(items[yield* index.get] ?? "Anchor")
      yield* Node.free
    }))
    yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
    return { index: index.get, used }
  })
}) {}
