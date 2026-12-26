/** Who is in a match: what a tick is told of them, and the slot the commit gives each one. */
import * as Schema from "effect/Schema"
import { freeze } from "../data.js"

/** One player of a tick, as whoever runs the match says it. */
export interface Member {
  readonly id: string
  /** Whether a person is at the controls. It is false while the link of a player is down. */
  readonly here: boolean
}

/** One player of a commit. */
export interface Placed extends Member {
  /** The lowest place that was free when the player joined. It is theirs until they leave. */
  readonly slot: number
}

const once = Schema.makeFilter((players: readonly { readonly id: string }[]) =>
  new Set(players.map(({ id }) => id)).size === players.length || "somebody is in the match twice")

/** The players of a tick, for the wire and a recording. */
export const Members = Schema.Array(Schema.Struct({ id: Schema.String, here: Schema.Boolean })).check(once)

/** The players of a commit, for a checkpoint. */
export const Players = Schema.Array(Schema.Struct({
  id: Schema.String, slot: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), here: Schema.Boolean
})).check(once, Schema.makeFilter(players =>
  players.every(({ slot }, i) => i === 0 || slot > players[i - 1]!.slot) || "the players are not in slot order"))

/** The same players, by nothing but what a tick is told of them. */
export const members = (players: readonly Member[]): readonly Member[] =>
  freeze(players.map(({ id, here }) => ({ id, here })))

/** Somebody at the controls for each of these ids. */
export const present = (ids: readonly string[]): readonly Member[] => freeze(ids.map(id => ({ id, here: true })))

/** Add players until there are this many. Nobody is at their controls. Each is called by the lowest number from there on that is free. */
export function filled(there: readonly Member[], fill: number): readonly Member[] {
  if (there.length >= fill) return there
  const all = [...there]
  for (let n = there.length; all.length < fill; n++) {
    const id = String(n)
    if (!there.some(player => player.id === id)) all.push({ id, here: false })
  }
  return freeze(all)
}

/** Whether two ticks are told the same. */
export const alike = (a: readonly Member[], b: readonly Member[]) =>
  a.length === b.length && a.every(({ id, here }, i) => id === b[i]!.id && here === b[i]!.here)

/**
 * Give everybody a slot, and list them by it. Who was there keeps theirs, and who joins gets the lowest one that is free,
 * in the order they are named. Every machine works this out from the same ticks, so nobody has to send it.
 */
export function place(before: readonly Placed[], now: readonly Member[]): readonly Placed[] {
  // Most ticks change nothing, and then the list stays the very same one.
  if (alike(before, now)) return before
  const kept = new Map(before.map(({ id, slot }) => [id, slot]))
  const taken = new Set(now.flatMap(({ id }) => kept.get(id) ?? []))
  let free = 0
  const placed = now.map(({ id, here }) => {
    let slot = kept.get(id)
    if (slot === undefined) {
      while (taken.has(free)) free++
      taken.add(slot = free)
    }
    return { id, slot, here }
  }).sort((a, b) => a.slot - b.slot)
  return alike(before, placed) ? before : freeze(placed)
}
