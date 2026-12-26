import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Current, rest } from "./internal/node/tree.js"

/**
 * Who somebody is in one match. It is theirs across reconnects. A room gives each newcomer an id that nobody had before
 * them in that match.
 */
export const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)).pipe(
  Schema.brand("arcadekit/Player/Id")
)
export type Id = typeof Id.Type

/** A station on one machine. Seat n of a session on this machine alone plays slot n. */
export const Seat = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export type Seat = typeof Seat.Type

/** What never changes about a player while they are in a match. */
export interface Info {
  readonly id: Id
  /** The lowest place that was free when they joined, from 0: a lane, a side, a colour. Whoever else leaves, it stays. */
  readonly slot: number
}

/**
 * Everybody in the match by slot, and whether a person is at their controls. `here` is false while the link of a player
 * is down. It is part of what enters a tick, so every machine and every replay sees it change at the same moment.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Player } from "arcadekit"
 *
 * class Boat extends Node.Service<Boat>()("Boat", {
 *   make: ({ slot }: { readonly player: Player.Id; readonly slot: number }) => Effect.succeed({ x: slot * 20 })
 * }) {}
 *
 * export class Race extends Node.Service<Race>()("Race", {
 *   make: Effect.fnUntraced(function*() {
 *     const boats = yield* Node.group("Boats", Boat)
 *     yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
 *       const slot = (yield* Player.all).find(({ id }) => id === player)!.slot
 *       yield* boats.spawn({ player, slot })
 *     }))
 *     yield* Node.connect(Node.left, player => boats.free(boat => boat.player === player))
 *     return { boats: boats.all }
 *   })
 * }) {}
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const all: Effect.Effect<readonly (Info & { readonly here: boolean })[], never, Current> =
  Effect.map(Current, node => rest(node).players as readonly (Info & { readonly here: boolean })[])
