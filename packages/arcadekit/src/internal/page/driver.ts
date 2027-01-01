/**
 * What runs a match for one machine, whether at home or in a room. A page asks every match the same few things, so only
 * this file knows that a match can run here, or in a room and be predicted here.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Frame } from "../../input/frame.js"
import type { Client } from "../../server/client.js"
import type { Mine } from "../kernel/wire.js"
import type { Paused } from "../kernel/records.js"
import type { Running } from "../kernel/session.js"

export interface Driver<E, R> {
  /** The simulation this machine runs. */
  readonly running: Running<E, R>
  /** The seats of this machine that play, and whom. It is the same list until that changes. */
  readonly mine: Mine
  readonly paused: Paused | undefined
  readonly play: (seats: readonly number[]) => void
  readonly freeze: (frozen: boolean) => void
  /** One tick, from the frame of each seat of this machine. */
  readonly advance: (frames: readonly Frame[]) => Effect.Effect<unknown, unknown, Scope.Scope | R>
}

/** A match that this machine runs alone. */
export const alone = <E, R>(running: Running<E, R>): Driver<E, R> => ({
  running, paused: undefined,
  get mine() { return running.stations },
  play: seats => running.seat(seats),
  freeze: running.freeze,
  advance: frames => Effect.flatMap(Effect.scope, scope => running.tick(
    Object.fromEntries(running.stations.flatMap(({ seat, player }) => frames[seat] ? [[player, frames[seat]]] : [])), scope))
})

/** A match in a room, predicted here. */
export const joined = <E, R>(client: Client<E, R>): Driver<E, R> => ({
  running: client.session,
  get mine() { return client.mine },
  get paused() { return client.paused },
  play: client.play, freeze: client.freeze, advance: client.advance
})
