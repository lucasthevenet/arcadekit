import * as Schema from "effect/Schema"
import type * as Player from "../Player.js"
import { freeze } from "./data.js"
import { capacity } from "./runtime.js"

/** Only the server can attach membership to a host. Keep the hook out of the public host options. */
export const HostRoster = Symbol("arcadekit/HostRoster")

export function rosterSource<T extends object>(options: T & { readonly [HostRoster]?: () => readonly Player.Status[] }) {
  return options[HostRoster]
}

/** Only public member identifiers belong in deterministic state. */
const member = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256))
export const Status = Schema.Union([
  Schema.Struct({ slot: Schema.Int, member, present: Schema.Literal(true) }),
  Schema.Struct({ slot: Schema.Int, member: Schema.NullOr(member), present: Schema.Literal(false) })
])
export const Roster = Schema.Array(Status).check(Schema.makeFilter(players => {
  const seen = new Set<string>()
  return players.length > 0 && players.every(({ slot, member }, index) => {
    if (slot !== index) return false
    if (member === null) return true
    if (seen.has(member)) return false
    seen.add(member)
    return true
  })
}))

const decode = Schema.decodeUnknownSync(Roster, { onExcessProperty: "error" })
const single = freeze([{ slot: 0, member: "0", present: true }])

export function initialPlayers(players: number | readonly Player.Status[] = 1): readonly Player.Status[] {
  if (players === 1) return single
  if (typeof players !== "number") return freeze(decode(players))
  return freeze(Array.from({ length: capacity(players) }, (_, slot) => ({ slot, member: String(slot), present: true })))
}

export function sameRoster(a?: readonly Player.Status[], b?: readonly Player.Status[]) {
  return a === b || (a !== undefined && b !== undefined && a.length === b.length &&
    a.every((p, i) => p.present === b[i]!.present && p.member === b[i]!.member))
}

export function updatePlayers(previous: readonly Player.Status[], players?: readonly Player.Status[]) {
  if (players === undefined || players === previous) return previous
  if (players.length !== previous.length) throw new RangeError("Cannot change the slot count of a running scene")
  const next = initialPlayers(players)
  return sameRoster(previous, next) ? previous : next
}
