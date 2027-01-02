/** What a replica exposes, and nothing of how. This is all that a page needs to have of a game. */
import type * as Schema from "effect/Schema"
import type { Action } from "../input/actions.js"
import { capacity } from "../internal/runtime.js"
import { isFromPlayer } from "../internal/said.js"
import type { Any as AnyMessage, FromPlayer } from "../Message.js"
import type * as Player from "../Player.js"

/** One view of a match: what one player may know of one tick, or what a spectator may. */
export interface Snapshot<out S, out V, out O> {
  readonly match: string
  /** Whose view this is, or null for that of a spectator. */
  readonly player: Player.Info | null
  readonly tick: number
  readonly shared: S
  readonly owner: O | undefined
  readonly entities: readonly { readonly id: string; readonly value: V }[]
}

export interface Options<S, V, O, Id extends string> {
  /** Raise it whenever the shape of the view changes. A page with another one is refused. */
  readonly version: number
  /** What everybody is told, also who only watches. */
  readonly shared: Schema.ConstraintCodec<S, unknown>
  /** What one player is told alone. */
  readonly owner?: Schema.ConstraintCodec<O, unknown>
  /** One of the things that come and go for a player. */
  readonly entity?: Schema.ConstraintCodec<V, unknown>
  /** The axes, buttons and vectors of the match. A page that shows it needs them in its layer. */
  readonly input?: Readonly<Record<string, Action<Id>>>
  /** The messages a player may send. A page does not have the game, so it sends none but these. */
  readonly accepts?: readonly FromPlayer[]
}

/** What `Replica.Contract` declares. The class is the type of its views, as the class of a message is that of its messages. */
export interface Contract<out Key extends string, out S, out V, out O, out Id extends string> {
  new (_: never): Snapshot<S, V, O>
  readonly key: Key
  readonly version: number
  readonly shared: Schema.ConstraintCodec<S, unknown>
  readonly owner?: Schema.ConstraintCodec<O, unknown>
  readonly entity?: Schema.ConstraintCodec<V, unknown>
  readonly input?: Readonly<Record<string, Action<Id>>>
  readonly accepts?: readonly FromPlayer[]
}
export type Any = Contract<string, any, any, any, string>

/** What a page is told through this contract: `Replica.View<typeof TableView>`. */
export type View<C extends Any> = C extends { new (_: never): infer A extends Snapshot<any, any, any> } ? A : never
export type SharedOf<C extends Any> = C extends Contract<any, infer S, any, any, any> ? S : never
export type EntityOf<C extends Any> = C extends Contract<any, any, infer V, any, any> ? V : never
export type OwnerOf<C extends Any> = C extends Contract<any, any, any, infer O, any> ? O : never
export type ListensOf<C extends Any> = C extends Contract<any, any, any, any, infer Id> ? Id : never

/**
 * Say what a page may know of a match, without saying how it is made. A page needs nothing else of a game to show it and to
 * play along, so keep the contract in a file that does not import the rules. `Replica.implement` gives it a way to be made.
 *
 * `shared` is for everybody, `owner` for the one player it is about, and there is an `entity` for each thing that comes and
 * goes. The class is also the type of its views.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Replica } from "arcadekit/replication"
 *
 * export class TableView extends Replica.Contract("Table", {
 *   version: 1,
 *   shared: Schema.Struct({ left: Schema.Int }),
 *   owner: Schema.Array(Schema.Int)
 * }) {}
 *
 * export const handOf = ({ owner }: TableView) => owner ?? []
 * ```
 *
 * @category Rooms
 * @since 1.0.0-alpha.4
 */
export function Contract<const Key extends string, S, V = never, O = never, const Id extends string = never>(
  key: Key, options: Options<S, V, O, Id>
): Contract<Key, S, V, O, Id> {
  if (!key.trim() || key.length > 256) throw new TypeError("A view needs a name of at most 256 characters")
  capacity(options.version)
  const other = (options.accepts as readonly AnyMessage[] | undefined)?.find(message => !isFromPlayer(message))
  if (other) throw new TypeError(`${other.tag} is not a Message.player, and a member sends nothing else`)
  return Object.assign(class {}, options, { key }) as never
}

/** What a page asks a room for to be shown this view, so that it cannot be taken for a game of the same name. */
export const asking = ({ key }: { readonly key: string }) => `view ${key}`
