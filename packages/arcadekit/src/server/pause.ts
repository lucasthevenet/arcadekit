/**
 * The pause of a match that several machines share: `pauses` decides on the host, `wishes` is the client's end of it.
 *
 * The simulation never knows of a pause. The host names a tick a whole prediction window past the one it has confirmed.
 * The link is ordered and nobody predicts further than a window, so no machine is past that tick when it hears of it.
 * Every machine runs on to it and waits there, on one and the same commit.
 */
import type { Paused } from "../internal/kernel/records.js"
import type { Ask, Hold } from "../internal/kernel/wire.js"

const shown = (now: Hold | undefined): Paused | undefined => now && Object.freeze({ by: now.by, left: now.left })

/** Decide which pause holds. Each member may use `allowance` ticks over the whole match. */
export function pauses(allowance: number, rate: number, window: number) {
  /** What each member who ever paused has left. Nothing refills it, so nobody gains by coming back. */
  const rest = new Map<string, number>()
  const left = (member: string) => rest.get(member) ?? allowance
  let now: Hold | undefined
  return {
    get now() { return now },
    get paused() { return shown(now) },
    /** The last tick that may run. */
    get at() { return now?.at ?? Infinity },
    /** One beat of the host, given who asks in the order of their links. Answers whether the peers have to be told. */
    beat(asking: readonly string[], confirmed: number): boolean {
      const before = now
      const able = asking.filter(member => left(member) > 0)
      const by = able.find(member => member === before?.by) ?? able[0]
      now = by === undefined ? undefined
        : { at: before?.at ?? confirmed + window, by, left: Math.ceil(left(by) / rate) }
      // Paid from the announcement on, so asking again and again stops the match no longer than asking once.
      if (by !== undefined) rest.set(by, left(by) - 1)
      return now?.by !== before?.by || now?.left !== before?.left
    }
  }
}

/** What one machine wants, what the host said last, and when to ask it. */
export function wishes(player: string | null, rate: number) {
  let wish = false, asked = false, order = 0, quiet = 0
  let now: Hold | undefined
  let paused: Paused | undefined
  return {
    get paused() { return paused },
    /** The last tick that may run. */
    get at() { return now?.at ?? Infinity },
    want(frozen: boolean) { wish = frozen },
    hear(pause: Hold | undefined) {
      now = pause
      paused = shown(pause)
    },
    /**
     * One beat of this machine's clock, and the ask that is due in it. A wish that changed goes out at once. While what
     * holds is not what this member wants it goes out again every quarter second, because the last one may be lost.
     */
    beat(): Ask | undefined {
      quiet++
      if (player === null || wish === asked && (wish === (now?.by === player) || quiet < rate / 4)) return undefined
      asked = wish
      quiet = 0
      return { order: ++order, frozen: wish }
    }
  }
}
