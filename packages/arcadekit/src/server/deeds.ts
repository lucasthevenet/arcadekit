/**
 * What players do once, such as a press or a message, on its way into the match in the order in which they did it.
 *
 * A frame that comes too late cannot change its own tick, so what was done in it happens in a later one. What the player
 * did after that must not overtake it, even when it came in time. And on a link whose packets overtake each other, the
 * older frame can still be on its way when the newer one is here. So each packet says which one before it did something.
 */
import { type Entry, type Frame, merge } from "../input/frame.js"
import { delayed, isPress, isTold, pressOf } from "../internal/input.js"
import { maxInput } from "../internal/kernel/wire.js"

/** What a frame does once: its presses, their groups and its messages, without anything it holds. */
function once({ actions, groups }: Frame): Frame | undefined {
  const done = Object.entries(actions).flatMap(([action, value]): readonly (readonly [string, Entry])[] =>
    isPress(value) && value.pressed ? [[action, pressOf(false, value)]] : isTold(value) ? [[action, value]] : [])
  return done.length === 0 ? undefined : { actions: Object.fromEntries(done), groups }
}

/** What a frame holds, without anything it does once. A wheel that turned stays in it, because turns add up in any order. */
const held = (frame: Frame): Frame => ({
  ...frame, groups: [],
  actions: Object.fromEntries(Object.entries(frame.actions).flatMap(([action, value]): readonly (readonly [string, Entry])[] =>
    isTold(value) ? [] : [[action, isPress(value) ? { held: value.held, pressed: false } : value]]))
})

/** The messages of a frame that does nothing but send some of one kind. */
function spoken({ actions }: Frame): string | undefined {
  const [first, ...more] = Object.entries(actions)
  return first !== undefined && more.length === 0 && isTold(first[1]) ? first[0] : undefined
}

/**
 * Both in one tick, if they are messages of one kind from two ticks in a row. Otherwise somebody who says something in
 * every tick would stay behind for ever once one frame was late. Anything else takes a tick of its own, because the game
 * decides only between two ticks who hears what comes next. A press that opens a menu has to be over before the one in it.
 * A commit has room for one more frame of full size for each player.
 */
function together(first: Frame, second: Frame): Frame | undefined {
  const kind = spoken(first)
  if (kind === undefined || kind !== spoken(second)) return undefined
  const both = merge(first, second)
  return JSON.stringify(both).length > maxInput ? undefined : both
}

/** For each packet of a machine, the tick of the one before it that did something, if this one does something too. */
export function deedsBefore() {
  let last: number | undefined
  return (tick: number, frames: Readonly<Record<string, Frame>>): number | undefined => {
    if (!Object.values(frames).some(frame => once(frame) !== undefined)) return undefined
    const before = last
    last = tick
    return before
  }
}

/** The link that something came over. */
export interface Source {
  readonly live: boolean
  /** The recent ticks that a packet arrived for. */
  readonly ticks: ReadonlySet<number>
}

/** What a player did in one tick. */
interface Deed {
  readonly tick: number
  readonly did: Frame
  /** Whether its tick was confirmed before it came. */
  readonly late: boolean
  readonly source: Source
  /** The tick of the packet before it that did something. */
  readonly after: number | undefined
}

/** What one player did and the match has not taken in yet. */
export class Deeds {
  /** In the order in which it was done. */
  private waiting: Deed[] = []
  /** The newest tick that has something of it. What comes next goes behind that. */
  private last = 0

  /** `capacity` is how many frames that came late may wait. `lateness` is how late one may be and still count. */
  constructor(private readonly capacity: number, private readonly lateness: number) {}

  /** Whether everything that was done before this has come, or will never count. */
  private follows({ after, source }: Deed, confirmed: number) {
    return after === undefined || after <= confirmed - this.lateness || !source.live || source.ticks.has(after) ||
      // A machine that names what never comes cannot make the room keep more than this.
      this.waiting.length > 2 * this.capacity
  }

  /** Take what a frame does, and answer with what goes into its own tick at once. What waits is not in it. */
  take(tick: number, frame: Frame, confirmed: number, source: Source, after: number | undefined): Frame {
    const did = once(frame)
    if (did === undefined) return frame
    const late = tick <= confirmed, deed: Deed = { tick, did, late, source, after }
    let at = this.waiting.length
    // What came over an earlier link was done earlier, whatever its tick.
    while (at > 0 && this.waiting[at - 1]!.source === source && this.waiting[at - 1]!.tick > tick) at--
    if (!late && at === 0 && tick > this.last && this.follows(deed, confirmed)) {
      this.last = tick
      return frame
    }
    // The one that the others wait for must still get in, so only those before it count. Twice as many wait at most.
    const fits = (those: readonly Deed[], most: number) => those.filter(one => one.late).length < most
    if (!late || fits(this.waiting.slice(0, at), this.capacity) && fits(this.waiting, 2 * this.capacity)) this.waiting.splice(at, 0, deed)
    return held(frame)
  }

  /**
   * What goes into the match now, and in which ticks. `next` is the tick that is about to run, or nothing while the match
   * stands still. What is in time goes into its own tick, also when that has run already on a prediction.
   */
  due(confirmed: number, predicted: number, next: number | undefined): ReadonlyMap<number, Frame> {
    const due = new Map<number, Frame>()
    let before: Deed | undefined
    for (let first = this.waiting[0]; first !== undefined && this.follows(first, confirmed); first = this.waiting[0]) {
      const own = first.tick > confirmed && first.tick > this.last
      const tick = own && first.tick <= predicted ? first.tick : next
      if (tick === undefined || own && first.tick > tick) break
      const now = delayed(first.did, tick - first.tick), there = due.get(tick)
      const all = tick > this.last ? now : there && first.tick - before!.tick === 1 ? together(there, now) : undefined
      if (all === undefined) break
      due.set(tick, all)
      this.last = tick
      before = this.waiting.shift()
    }
    return due
  }

  /** What still goes into the ticks that are open, one after the other, because the player leaves with the next one. */
  leave(confirmed: number, predicted: number): ReadonlyMap<number, Frame> {
    const due = new Map<number, Frame>()
    for (const { tick: own, did } of this.waiting) {
      const tick = this.last = Math.max(own, confirmed + 1, this.last + 1)
      if (tick > predicted) break
      due.set(tick, delayed(did, tick - own))
    }
    this.waiting = []
    return due
  }

  /** Forget what was done for ticks that have not run, because the link that sent it is gone. */
  withdraw(predicted: number) {
    // Each link can send the open ticks once more, so whoever comes back over and over must not pile them up.
    this.waiting = this.waiting.filter(({ tick }) => tick <= predicted).slice(0, 2 * this.capacity)
    this.last = Math.min(this.last, predicted)
  }
}
