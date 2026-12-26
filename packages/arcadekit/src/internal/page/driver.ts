/**
 * What runs a match for one machine, whether at home or in a room. A page asks every match the same few things, so only
 * this file knows that a match can run here, be predicted here, or merely be shown here.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Frame } from "../../input/frame.js"
import type { View } from "../../replication/model.js"
import type { Peer } from "../../replication/peer.js"
import type { Client } from "../../server/SessionHost.js"
import type { Mine } from "../kernel/wire.js"
import type { Paused, State } from "../kernel/records.js"
import type { Running } from "../kernel/session.js"

type Shown = View<unknown, unknown, unknown>

export interface Driver<E, R> {
  /** The simulation this machine runs. A match that is only shown has none. */
  readonly running: Running<E, R> | undefined
  /** The seats of this machine that play, and whom. It is the same list until that changes. */
  readonly mine: Mine
  /** What this machine may see of a match that is shown to it, or nothing for one that it can ask itself. */
  readonly views: readonly Shown[] | undefined
  readonly paused: Paused | undefined
  readonly play: (seats: readonly number[]) => void
  readonly freeze: (frozen: boolean) => void
  /** One tick, from the frame of each seat of this machine. */
  readonly advance: (frames: readonly Frame[]) => Effect.Effect<unknown, unknown, Scope.Scope | R>
}

/** A match that this machine runs alone. With `look` its page sees it only as a room would show it. */
export function alone<E, R>(
  running: Running<E, R>, look?: (state: State, players: readonly string[]) => readonly Shown[]
): Driver<E, R> {
  const see = () => look?.(running.confirmed, running.stations.map(({ player }) => player))
  let views = see()
  return {
    running, paused: undefined,
    get mine() { return running.stations },
    get views() { return views },
    play: seats => running.seat(seats),
    freeze: running.freeze,
    advance: frames => Effect.gen(function*() {
      const given = Object.fromEntries(running.stations.flatMap(({ seat, player }) => frames[seat] ? [[player, frames[seat]]] : []))
      yield* running.tick(given, yield* Effect.scope)
      views = see()
    })
  }
}

/** Whom a link plays. A room that settled the player itself also said which seat it is, and that is for good. */
const seated = <T extends { readonly mine: Mine }>(peer: T, fixed: number | undefined) => {
  let given: Mine = [], mine: Mine = []
  return () => {
    if (fixed === undefined) return peer.mine
    if (peer.mine !== given) mine = (given = peer.mine).map(({ player }) => ({ seat: fixed, player }))
    return mine
  }
}

/** A match in a room, predicted here. */
export function joined<E, R>(client: Client<E, R>, fixed: number | undefined): Driver<E, R> {
  const mine = seated(client, fixed)
  return {
    running: client.session, views: undefined,
    get mine() { return mine() },
    get paused() { return client.paused },
    play: seats => { if (fixed === undefined) client.play(seats) },
    freeze: client.freeze,
    advance: frames => client.advance(fixed === undefined ? frames : frames[fixed])
  }
}

/** A match in a room that this machine may not run. */
export function watched(peer: Peer<unknown, unknown, unknown>, fixed: number | undefined): Driver<never, never> {
  const mine = seated(peer, fixed)
  // Packets arrive between two beats of the page, so a frame of it never sees a view change.
  let views = peer.latest(), playing = mine()
  return {
    running: undefined,
    get mine() { return playing },
    get views() { return views },
    get paused() { return peer.paused },
    play: seats => { if (fixed === undefined) peer.play(seats) },
    freeze: peer.freeze,
    advance: frames => Effect.suspend(() => {
      views = peer.latest()
      playing = mine()
      return peer.send(fixed === undefined ? frames : frames[fixed] ?? frames[0]!)
    })
  }
}
