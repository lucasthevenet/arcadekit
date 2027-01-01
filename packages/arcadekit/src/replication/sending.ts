/**
 * What a machine that does not run the match itself sends its room: a frame of each of its players for every tick. The room
 * waits for each of them, so none is left out. When it is a few ticks ahead of what it has heard of, it holds.
 */
import { type Frame, merge, neutral } from "../input/frame.js"
import { fit, paced } from "../internal/input.js"
import type { Wire } from "../internal/kernel/wire.js"
import { deedsBefore } from "../server/deeds.js"
import type { wishes } from "../server/pause.js"

export interface SendingOptions {
  readonly match: string
  /** How many ticks ahead of the newest one it knows it may send. Eight by default. */
  readonly lead?: number | undefined
}

/**
 * The next packet with frames, from the frame of each seat and the newest tick that this machine knows. While it holds
 * there is none, and what the players do goes into the next one, so a press or a turn of the wheel is late but never lost.
 * While the match stands still there is none either, and what they do is forgotten.
 */
export function sending(wish: ReturnType<typeof wishes>, wire: Wire, { match, lead: wanted = 8 }: SendingOptions) {
  const lead = Math.max(1, Math.trunc(wanted)), before = deedsBefore()
  /** The newest tick a frame of this machine was sent for, so two ticks never carry the same number. */
  let sent = 0
  /** What the ticks this machine held for would have sent, and what a wheel turned beyond the step one frame takes. */
  let carried: ReadonlyMap<string, Frame> = new Map()
  /** How many frames the last tick of the page sent. */
  let ran = 1
  return (given: readonly Frame[], known: number): string | undefined => {
    const { mine } = wish
    if (mine.length === 0) return undefined
    const tick = Math.max(sent + 1, known + 1)
    if (tick > wish.at) {
      // The match stands still here. What the players do meanwhile must not happen when it goes on.
      carried = new Map()
      ran = 0
      return undefined
    }
    const holds = sent !== 0 && sent - known >= lead, later = new Map<string, Frame>(), frames: Record<string, Frame> = {}
    mine.forEach(({ seat, player }) => {
      const frame = paced(given[seat] ?? neutral, ran, Number(!holds))
      const kept = carried.get(player), next = kept === undefined ? frame : merge(kept, frame)
      if (holds) return void later.set(player, next)
      const [now, left] = fit(next)
      frames[player] = now
      if (left !== undefined) later.set(player, left)
    })
    carried = later
    ran = Number(!holds)
    if (holds) return undefined
    sent = tick
    return wire.input(match, sent, frames, before(sent, frames))
  }
}
