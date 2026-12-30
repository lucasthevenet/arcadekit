/**
 * How far a machine runs ahead of its room, and which frames it plays and sends to hold that lead. What its players do
 * shows at once, and gets to the room just before the room runs that tick.
 */
import { type Frame, merge, neutral, predict } from "../input/frame.js"
import { fit, paced } from "../internal/input.js"
import { lead } from "./lead.js"
import type { wishes } from "./pause.js"

/** The frame of each player of this machine for one tick. */
export type Frames = ReadonlyMap<string, Frame>

export function pacing(wish: ReturnType<typeof wishes>, rate: number, window: number) {
  const measure = lead(rate, window)
  /** The frame of each player for a tick that was not run, folded into the next one that is. */
  let carried: Frames = new Map()
  /** How many ticks the match ran in the last tick of its host. */
  let ran = 1
  /** What a wheel turned beyond the full step an axis moves in one tick. The next tick takes it in. */
  let over: Frames = new Map()

  /** The frame of each player of this machine, with what is still to be taken in of an earlier one. */
  const sampled = (given: readonly Frame[], before: Frames = new Map()): Frames =>
    new Map(wish.mine.map(({ seat, player }) => {
      const frame = given[seat] ?? neutral, kept = before.get(player)
      return [player, kept === undefined ? frame : merge(kept, frame)]
    }))

  return {
    measure, sampled,
    /** What the next tick takes of these frames. What a wheel turned beyond that is for the one after. */
    fitted(frames: Frames): Frames {
      const left = new Map<string, Frame>()
      const now = new Map(Array.from(frames, ([player, frame]) => {
        const kept = over.get(player), [now, more] = fit(kept === undefined ? frame : merge(kept, frame))
        if (more !== undefined) left.set(player, more)
        return [player, now]
      }))
      over = left
      return now
    },
    /**
     * The frames of the ticks to run now: none, one or two of them. While the match stands still there is no answer, and
     * what the players do is forgotten.
     */
    take(given: readonly Frame[], { confirmed, predicted }: { readonly confirmed: number; readonly predicted: number }): readonly Frames[] | undefined {
      const room = wish.at - predicted
      if (room <= 0) {
        carried = new Map()
        ran = 0
        return undefined
      }
      const ahead = predicted - confirmed, want = measure.value
      // A one-tick deadband keeps the local cadence steady when confirmations arrive in bunches.
      const steps = Math.max(0, Math.min(window - ahead, room, ahead < want - 2 ? 2 : ahead > want ? 0 : 1))
      carried = sampled(given.map(frame => paced(frame, ran, steps)), carried)
      ran = steps
      if (steps === 0) return []
      const first = carried
      carried = new Map()
      // The device was sampled once, so every further tick of this host tick repeats the hold and nothing done once.
      return Array.from({ length: steps }, (_, i) => i === 0 ? first
        : new Map(Array.from(first, ([player, frame]) => [player, predict(frame)])))
    }
  }
}
