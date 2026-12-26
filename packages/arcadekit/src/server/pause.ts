/**
 * The pause of a match that several machines share: `pauses` decides on the host, `wishes` is the client's end of it.
 *
 * The simulation never knows of a pause. The host names a tick a whole prediction window past the one it has confirmed.
 * The link is ordered and nobody predicts further than a window, so no machine is past that tick when it hears of it.
 * Every machine runs on to it and waits there, on one and the same commit.
 */
import type { Paused } from "../internal/kernel/records.js"
import type { Ask, Hold, Mine, Told } from "../internal/kernel/wire.js"

const shown = (now: Hold | undefined): Paused | undefined => now && Object.freeze({ by: now.by, left: now.left })

/** A machine that asks for a pause. */
export interface Asking {
  /** The players it speaks for. The first who has time left is the one the pause is named after. */
  readonly players: readonly string[]
  /** What stands for the machine itself, so that new players give it no new time. */
  readonly machine: string
}

/** Decide which pause holds. Each member may use `allowance` ticks over the whole match, and so may each machine. */
export function pauses(allowance: number, rate: number, window: number) {
  /** What everybody who ever paused has left. Nothing refills it, so nobody gains by coming back. */
  const rest = new Map<string, number>()
  const left = (who: string) => rest.get(who) ?? allowance
  let now: Hold | undefined
  return {
    get now() { return now },
    get paused() { return shown(now) },
    /** The last tick that may run. */
    get at() { return now?.at ?? Infinity },
    /** One beat of the host, given who asks in the order of their links. Answers whether the peers have to be told. */
    beat(asking: readonly Asking[], confirmed: number): boolean {
      const before = now
      const able = asking.flatMap(({ players, machine }) => left(machine) === 0 ? [] : players.flatMap(player =>
        left(player) === 0 ? [] : [{ player, players, machine }]))
      const by = able.find(({ player }) => player === before?.by) ?? able[0]
      now = by === undefined ? undefined : {
        at: before?.at ?? confirmed + window, by: by.player,
        left: Math.ceil(Math.min(left(by.machine), left(by.player)) / rate)
      }
      // Paid from the announcement on, so asking again and again stops the match no longer than asking once. Everybody
      // at the machine pays, so two people on a couch have no more time than one.
      if (by !== undefined) for (const who of [by.machine, ...by.players]) rest.set(who, Math.max(0, left(who) - 1))
      return now?.by !== before?.by || now?.left !== before?.left
    }
  }
}

const same = (a: readonly number[] | undefined, b: readonly number[] | undefined) =>
  a === b || a?.length === b?.length && a!.every((seat, i) => seat === b![i])

/** What one machine wants, what the host said last, and when to ask it. */
export function wishes(rate: number, given: Mine) {
  let mine = given
  let frozen = false
  /** The seats that shall play. A machine that never says so keeps the players it was given. */
  let seats: readonly number[] | undefined
  let asked: { readonly frozen: boolean; readonly seats: readonly number[] | undefined } = { frozen: false, seats: undefined }
  let order = 0, heard = 0, quiet = 0
  let now: Hold | undefined
  let paused: Paused | undefined
  return {
    /** Whom this machine plays, by seat. It is the same list until that changes. */
    get mine() { return mine },
    get paused() { return paused },
    /** The last tick that may run. */
    get at() { return now?.at ?? Infinity },
    freeze(next: boolean) { frozen = next },
    play(next: readonly number[]) { seats = [...new Set(next)].toSorted((a, b) => a - b) },
    hear(said: Told) {
      if (JSON.stringify(said.mine) !== JSON.stringify(mine)) mine = said.mine
      now = said.pause
      paused = shown(now)
      heard = Math.max(heard, said.asked)
    },
    /**
     * One beat of this machine's clock, and the ask that is due in it. A wish that changed goes out at once, and again
     * every quarter second until the host has heard it, because it may be lost. Somebody who plays nobody stops nothing.
     */
    beat(): Ask | undefined {
      quiet++
      const wish = { frozen: frozen && mine.length > 0, seats }
      const last = asked.seats ?? mine.map(({ seat }) => seat)
      const news = wish.frozen !== asked.frozen || seats !== undefined && !same(seats, last)
      if (!news && (heard >= order || quiet < rate / 4)) return undefined
      asked = wish
      quiet = 0
      return { order: news ? ++order : order, frozen: wish.frozen, ...(seats && { seats }) }
    }
  }
}
