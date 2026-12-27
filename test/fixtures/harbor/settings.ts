import { Effect } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Ui } from "./controls.ts"

/** The rebinding screen of one person, on top of whatever they opened it from. */
export class Settings extends Node.Service<Settings>()("Settings", {
  make: Effect.gen(function*() {
    const { id: seat } = yield* Seat.Me, keys = yield* Input.bindings, row = yield* Node.state(0)
    // Two people share the keys of the menus, so what the other one does must not reach the screen behind either.
    yield* Seat.anyone.capture("all")
    yield* Node.connect(Input.pressed(Ui.Up), () => row.update(i => Math.max(0, i - 1)))
    yield* Node.connect(Input.pressed(Ui.Down), () => row.update(i => Math.min(keys.actions.length - 1, i + 1)))
    yield* Node.connect(Input.pressed(Ui.Confirm), Effect.fnUntraced(function*() {
      const action = keys.actions[yield* row.get]
      if (action) yield* keys.listen(action)
    }))
    yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
    return { seat, row: row.get, keys }
  })
}) {}

export const SettingsView = Browser.node(Settings, Effect.fnUntraced(function*(h, { seat, keys, row }) {
  const at = yield* row, waiting = yield* keys.listening
  const labels = yield* Effect.forEach(keys.actions, action =>
    waiting === action ? Effect.succeed("Press a key...") : keys.label(action))
  return h.table.attrs({ class: "settings", "data-seat": String(seat) }).children(
    h.tbody(...keys.actions.map((action, i) =>
      h.tr.key(action.id).attrs({ "data-action": action.id, "data-at": i === at ? "on" : "off" }).children(
        h.th(i === at ? `> ${action.id}` : action.id), h.td(labels[i]!)
      )))
  )
}))
