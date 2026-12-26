import { Effect } from "effect"
import { Input, Node, type Player } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Ui } from "./controls.ts"

/** The rebinding screen, on top of whatever opened it. It rebinds the seat of the player who did. */
export class Settings extends Node.Service<Settings>()("Settings", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    yield* Node.capture("all")
    const row = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Ui.Up, player), () => row.update(i => Math.max(0, i - 1)))
    yield* Node.connect(Node.pressed(Ui.Down, player), Effect.fnUntraced(function*() {
      const { actions } = yield* Input.Bindings
      yield* row.update(i => Math.min(actions.length - 1, i + 1))
    }))
    yield* Node.connect(Node.pressed(Ui.Confirm, player), Effect.fnUntraced(function*() {
      const { actions, listen } = yield* Input.Bindings, action = actions[yield* row.get]
      if (action) yield* listen((yield* Node.players).indexOf(player), action)
    }))
    yield* Node.connect(Node.pressed(Ui.Back, player), () => Node.free)
    return { row: row.get }
  })
}) {}

export const SettingsView = Browser.node(Settings, Effect.fnUntraced(function*(h, settings) {
  const { actions, label, listening } = yield* Input.Bindings
  const row = yield* settings.row, waiting = yield* listening
  const cells = yield* Effect.forEach(actions, action =>
    Effect.forEach(h.seats, ({ seat }) =>
      waiting?.action === action.id && waiting.seat === seat ? Effect.succeed("Press a key...") : label(seat, action)))
  return h.table.attrs({ class: "settings" }).children(
    h.tbody(...actions.map((action, i) =>
      h.tr.key(action.id).attrs({ "data-action": action.id, "data-at": i === row ? "on" : "off" }).children(
        h.th(i === row ? `> ${action.id}` : action.id),
        ...cells[i]!.map((text, seat) => h.td.key(String(seat)).attrs({ "data-seat": String(seat) }).children(text))
      )))
  )
}))
