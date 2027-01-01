/**
 * How far a machine runs ahead of its room, and which frames it plays and sends to hold that lead. What its players do
 * shows at once, and gets to the room just before the room runs that tick.
 */
import { type Frame, merge, neutral, predict } from "../input/frame.js"
import { delayed, fit, paced, reach, twice } from "../internal/input.js"
import { lead } from "./lead.js"
import type { wishes } from "./pause.js"

/** The frame of each player of this machine for one tick. */
export type Frames = ReadonlyMap<string, Frame>

/**
 * What a player did that no tick has taken, oldest first: one frame for each tick to come. A button that is pressed again
 * begins the next one, so two taps stay two taps. The last one that there is room for takes in all the rest. Each waits a tick
 * longer than the one before it, so with more of them a press could not say any more when it was.
 */
type Row = readonly Frame[]

const joined = (row: Row, frame: Frame): Row => {
  const last = row.at(-1)
  if (last === undefined) return [frame]
  return row.length < reach && twice(last, frame) ? [...row, frame] : [...row.slice(0, -1), merge(last, frame)]
}

/**
 * The frame for one of the next ticks, counted from 0. What a player holds is always what the newest frame says. The device
 * was sampled once, so a tick beyond the row repeats the hold and nothing done once.
 */
const frameAt = (row: Row, at: number): Frame => {
  const frame = row[at], held = predict(row.at(-1)!)
  if (frame === undefined) return held
  return delayed(at === row.length - 1 ? frame : merge(frame, held), at)
}

export function pacing(wish: ReturnType<typeof wishes>, rate: number, window: number) {
  const measure = lead(rate, window)
  /** The row of each player. Every press in it says when it was before the end of the next tick that is run. */
  let waiting: ReadonlyMap<string, Row> = new Map()
  /** How many ticks the match ran in the last tick of its host. */
  let ran = 1
  /** What a wheel turned beyond the full step an axis moves in one tick. The next tick takes it in. */
  let over: Frames = new Map()

  /** The frame of each player of this machine. */
  const sampled = (given: readonly Frame[]): Frames =>
    new Map(wish.mine.map(({ seat, player }) => [player, given[seat] ?? neutral]))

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
        waiting = new Map()
        ran = 0
        return undefined
      }
      const ahead = predicted - confirmed, want = measure.value
      // A one-tick deadband keeps the local cadence steady when confirmations arrive in bunches.
      const steps = Math.max(0, Math.min(window - ahead, room, ahead < want - 2 ? 2 : ahead > want ? 0 : 1))
      const rows = Array.from(sampled(given.map(frame => paced(frame, ran, steps))), ([player, frame]) =>
        [player, joined(waiting.get(player) ?? [], frame)] as const)
      waiting = new Map(rows.map(([player, row]) => [player, row.slice(steps).map(frame => delayed(frame, steps))]))
      ran = steps
      return Array.from({ length: steps }, (_, at) => new Map(rows.map(([player, row]) => [player, frameAt(row, at)])))
    }
  }
}
