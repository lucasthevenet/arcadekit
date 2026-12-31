/**
 * What runs a match for one machine, whether at home or in a room. A page asks every match the same few things, so only
 * this file knows that a match can run here, or in a room that tells this machine all of it or a part.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Frame } from "../../input/frame.js"
import type { Attending } from "../../server/attend.js"
import type { Client } from "../../server/client.js"
import type { Beat } from "../../server/showing.js"
import type { Mine } from "../kernel/wire.js"
import type { Paused } from "../kernel/records.js"
import type { Running } from "../kernel/session.js"
import type { Progress } from "../kernel/timeline.js"

export interface Driver<E, R> {
  /** The simulation this machine runs. A game with `authority: "server"` has none in a room. */
  readonly running: Running<E, R> | undefined
  /** The seats of this machine that play, and whom. It is the same list until that changes. */
  readonly mine: Mine
  /** What the players here may know of such a game that runs in a room. */
  readonly told?: Beat | undefined
  readonly progress?: (() => Progress) | undefined
  readonly paused: Paused | undefined
  /** How much has come of the geometry of such a game that is on its way, and all that this machine has of it. */
  readonly loading?: Attending["loading"]
  readonly holds?: Attending["holds"]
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

/** A match of a game with `authority: "server"` in a room. This machine has the part of the game that its players may know. */
export function attended(room: Attending): Driver<never, never> {
  // Packets arrive between two beats of the page, so a frame of it never sees the game change.
  let told = room.beat(), { mine } = room
  return {
    running: undefined,
    get mine() { return mine },
    get told() { return told },
    get paused() { return room.paused },
    get loading() { return room.loading },
    get holds() { return room.holds },
    play: room.play, freeze: room.freeze, progress: room.progress,
    // What was told before the link broke has happened, so the page hears it all the same.
    advance: frames => Effect.ensuring(room.advance(frames), Effect.sync(() => {
      told = room.beat()
      mine = room.mine
    }))
  }
}
