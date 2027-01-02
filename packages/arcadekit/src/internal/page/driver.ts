/**
 * What runs a match for one machine, whether at home or in a room. A page asks every match the same few things, so only
 * this file knows that a match can run here, in a room and be predicted here, or nowhere on this machine.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Frame } from "../../input/frame.js"
import type { FromPlayer } from "../../Message.js"
import type { Info } from "../../Player.js"
import type { Client } from "../../server/client.js"
import type { Connection } from "../../transport/Transport.js"
import type { Mine } from "../kernel/wire.js"
import type { Paused, State } from "../kernel/records.js"
import type { Running } from "../kernel/session.js"
import type { Saved, View } from "../node/tree.js"

/** What a page gets to know of a match that it is only shown. */
export interface Sight {
  readonly tick: number
  readonly players: readonly Info[]
  /** What the match answers with when it is asked for its model. */
  readonly model: unknown
  /** The nodes that this machine is shown, with what each of its players knows in a part of its own. */
  readonly game: View<unknown>
  /** The part of one player, or without one that of the first. Nothing, when there is none. */
  readonly of: (player: string | undefined) => Saved | undefined
}

/**
 * Stands between a page and a match, and says what the page knows of it. The page knows no more of a look than this:
 * `arcadekit/replication` makes one.
 */
export interface Look {
  /** What the page asks a room for, in place of the game. */
  readonly name: string
  readonly version: number
  /** The messages that the match takes from a player, by tag. */
  readonly accepts: ReadonlyMap<string, FromPlayer>
  /** The classes of the nodes that it may show. */
  readonly shows: { readonly has: (type: string) => boolean }
  /** Take part in a match of a room, over a link that has greeted it. It answers once there is something to see. */
  readonly join: (
    connection: Connection, options: { readonly match: string; readonly dt: number }
  ) => Effect.Effect<Driver<never, never>, unknown, Scope.Scope>
  /** Begin to look at a match that this machine runs. What comes back is asked after every tick, for these players. */
  readonly here?: () => (confirmed: State, players: readonly string[]) => Sight
}

export interface Driver<E, R> {
  /** The simulation this machine runs. A match of a room that it only looks at has none. */
  readonly running: Running<E, R> | undefined
  /** All that the page knows, when it only looks at the match. */
  readonly sight?: Sight | undefined
  /** The seats of this machine that play, and whom. It is the same list until that changes. */
  readonly mine: Mine
  readonly paused: Paused | undefined
  readonly play: (seats: readonly number[]) => void
  readonly freeze: (frozen: boolean) => void
  /** One tick, from the frame of each seat of this machine. */
  readonly advance: (frames: readonly Frame[]) => Effect.Effect<unknown, unknown, Scope.Scope | R>
}

/** A match that this machine runs alone. With a look, the page knows only that of it. */
export function alone<E, R>(running: Running<E, R>, look?: ReturnType<NonNullable<Look["here"]>>): Driver<E, R> {
  const see = () => look?.(running.confirmed as State, running.stations.map(({ player }) => player))
  let sight = see()
  return {
    running, paused: undefined,
    get sight() { return sight },
    get mine() { return running.stations },
    play: seats => running.seat(seats),
    freeze: running.freeze,
    advance: frames => Effect.flatMap(Effect.scope, scope => Effect.map(running.tick(
      Object.fromEntries(running.stations.flatMap(({ seat, player }) => frames[seat] ? [[player, frames[seat]]] : [])), scope
    ), () => { sight = see() }))
  }
}

/** A match in a room, predicted here. */
export const joined = <E, R>(client: Client<E, R>): Driver<E, R> => ({
  running: client.session,
  get mine() { return client.mine },
  get paused() { return client.paused },
  play: client.play, freeze: client.freeze, advance: client.advance
})
