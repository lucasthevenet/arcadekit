import { Effect } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Ui } from "./controls.ts"

/** The rebinding screen of one person, on top of whatever they opened it from. */
export class Settings extends Node.Service<Settings>()("Settings", {
  make: Effect.gen(function*() {
    const { id: seat } = yield* Seat.Me, keys = yield* Input.bindings, row = yield* Node.state(0)
    /** A row for each key that this person can exchange. The row after the last one restores the defaults. */
    const slots = Effect.map(Effect.forEach(keys.actions, keys.slots), all => all.flat())
    // Two people share the keys of the menus, so what the other one does must not reach the screen behind either.
    yield* Seat.anyone.capture("all")
    yield* Node.connect(Input.pressed(Ui.Up), () => row.update(i => Math.max(0, i - 1)))
    yield* Node.connect(Input.pressed(Ui.Down), Effect.fnUntraced(function*() {
      const last = (yield* slots).length
      yield* row.update(i => Math.min(last, i + 1))
    }))
    yield* Node.connect(Input.pressed(Ui.Confirm), Effect.fnUntraced(function*() {
      const slot = (yield* slots)[yield* row.get]
      yield* slot ? keys.listen(slot) : keys.reset()
    }))
    yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
    return { seat, row: row.get, keys, slots }
  })
}) {}

export const SettingsView = Browser.node(Settings, Effect.fnUntraced(function*(h, { seat, row, slots }) {
  const at = yield* row, all = yield* slots
  const mark = (i: number, name: string) => i === at ? `> ${name}` : name
  return h.table.attrs({ class: "settings", "data-seat": String(seat) }).children(
    h.tbody(
      ...all.map(({ action, end, label, listening, shared }, i) =>
        h.tr.key(String(i)).attrs({ "data-action": action.id, "data-at": i === at ? "on" : "off" }).children(
          h.th(mark(i, end ? `${action.id} ${end < 0 ? "-" : "+"}` : action.id)),
          h.td(listening ? "Press a key..." : shared.length > 0 ? `${label}, as ${shared.map(({ id }) => id).join(", ")}` : label)
        )),
      h.tr.key("reset").attr("data-at", at === all.length ? "on" : "off").children(h.th(mark(all.length, "Restore the defaults")))
    )
  )
}))
