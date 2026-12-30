/**
 * How time goes in a node. Everything that takes time counts ticks of its own node, which are those of the match unless a
 * node above says otherwise with `Node.timeScale`. Then a tick of the match is only a part of one, or several.
 */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { bornOf, recall } from "./tree.js"
import type { Live, Run, Tree } from "./tree.js"

/** A duration in ticks of this tree. Anything that takes time takes one tick or more. */
export function ticksIn({ dt }: Pick<Tree, "dt">, duration: Duration.Input): number {
  const ticks = Math.max(1, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(duration)) / dt))
  if (!Number.isSafeInteger(ticks)) throw new RangeError("A timer needs an end")
  return ticks
}

/** A tick can be cut into this many parts. Each whole percent of it is a whole number of them, and so is 1/2 to 1/16. */
const parts = 3_603_600

/**
 * The same number of ticks, on the nearest part. Sums of fractions drift apart from what they stand for, and then a timer
 * is due a tick late. What went through here is one certain number for each part, so equal times are equal numbers.
 */
export const exact = (ticks: number): number => Number.isInteger(ticks) ? ticks : Math.round(ticks * parts) / parts

/** Some ticks, of which there can be a part. */
export const Ticks = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/**
 * The clock of a node with a `Node.timeScale`. It was at `at` after tick `since` of the match, and goes on by `pace` in each
 * tick after that. So it is written when the pace changes, and not while time passes.
 *
 * It goes on between two turns of the node as well. So what begins there is timed from that moment, and whoever looks
 * then sees a tween, a timeline or a cooldown where it is by now. A turn takes in one step what has gone by since the last.
 */
export type Clock = typeof Clock.Type
export const Clock = Schema.Struct({
  at: Ticks, since: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), pace: Ticks,
  /** It has a turn in each of this many ticks, and takes all of them in one step then. */
  every: Schema.Int.check(Schema.isGreaterThan(0)),
  /** Which of the turns are its own. See `turnsOf`. */
  whose: Schema.Int,
  /** How much of `at` has gone by since its last turn. */
  owed: Ticks,
  /** Which tier it is in, for a node that is awake near somebody. */
  tier: Schema.Int,
  /** One of its turns came while time stood still, so it has that in the first tick after `since`. */
  due: Schema.Boolean
})

/**
 * Which of the turns are those of a node. Nodes of one class often have numbers with the same distance, and would all have
 * theirs in the same tick. So the number is scattered first.
 */
export const turnsOf = (id: number): number => Math.imul(id, 0x9e3779b1) >>> 16

/** The last tick in which it had its turn, or `since` when it had none after that. */
export const turnAt = ({ since, every, whose, pace, due }: Clock, tick: number): number =>
  pace === 0 || tick <= since ? since : Math.max(due ? since + 1 : since, tick - (tick + whose) % every)
/** The next tick in which it has a turn, from this one on, which is one after `since`. */
export const nextTurn = ({ since, every, whose, pace, due }: Clock, tick: number): number =>
  pace === 0 ? Infinity : due && tick === since + 1 ? tick : tick + (every - (tick + whose) % every) % every
/**
 * Whether a turn came while time stood still, up to this tick. It has that as soon as time goes on. Otherwise a stop could
 * take it away, and a node whose time stands still in every second tick might never have one.
 */
export const dueAt = ({ since, every, whose, pace, owed, due }: Clock, tick: number): boolean =>
  pace === 0 && owed > 0 && (due || Math.floor((tick + whose) / every) > Math.floor((since + whose) / every))

/** How far it goes in some ticks of the match. The parts are multiplied as whole numbers, so nothing is lost. */
const wayIn = ({ pace }: Clock, ticks: number): number => Math.round(pace * parts) * ticks / parts
/** Where a clock is after a tick of the match. */
export const clockAt = (clock: Clock, tick: number): number => tick === clock.since ? clock.at : exact(clock.at + wayIn(clock, tick - clock.since))
/** How much of its time has gone by since its last turn, after a tick of the match. */
export const lagAt = (clock: Clock, tick: number): number => {
  const turn = turnAt(clock, tick)
  return exact((turn === clock.since ? clock.owed : 0) + wayIn(clock, tick - turn))
}
/** How much time its turn in a tick of the match takes, which is nothing in a tick without one. */
export const stepIn = (clock: Clock, tick: number): number => {
  const { since, every, pace, owed } = clock
  if (every === 1 && owed === 0) return pace
  const turn = turnAt(clock, tick)
  return turn !== tick || turn === since ? 0 : exact(pace + lagAt(clock, tick - 1))
}

/** What a node declared about its time: the cell of its clock, and what says how fast it goes. */
export interface Scaled {
  readonly cell: number
  /** How fast it goes by what never changes, and what is asked for the rest in each tick. */
  scale: number
  readonly asked: Run<number>[]
  /** For a node that is awake near somebody: the tier it is in now, and how often it has a turn in each. */
  tiers?: { readonly now: () => number; readonly every: (tier: number) => number; readonly rate: (tier: number) => number }
  /**
   * The next tick in which it is asked how fast it goes, and the one in which it has its next turn. Both follow from the clock.
   * They are not part of a commit, so they count for nothing once the tree has gone to another one.
   */
  asks: number
  next: number
}

/** The node whose clock counts for what is around this one. Nothing is the clock of the match. */
const keeperAround = ({ parent, beside }: Live): Live | undefined =>
  parent && (beside ? keeperAround(parent) : keeperOf(parent))
const keeperOf = (node: Live): Live | undefined => node.scaled ? node : keeperAround(node)

/** The time of one node, or the time around it. */
export class Time {
  /** It never changes once the nodes above are made. Null is the match. */
  private keeper: Live | null | undefined
  constructor(private readonly node: Live, private readonly around: boolean) {}
  /** The node whose clock it goes by. Null is the match. */
  whose(): Live | null {
    const { node } = this
    let { keeper } = this
    if (keeper === undefined) {
      keeper = (this.around ? keeperAround(node) : keeperOf(node)) ?? null
      if (node.tree.making === 0) this.keeper = keeper
    }
    return keeper
  }
  clock(): Clock | undefined {
    const keeper = this.whose()
    if (keeper === null) return undefined
    const { cell } = keeper.scaled!
    recall(keeper, cell)
    return keeper.cells[cell] as Clock
  }
  /** The ticks that have gone by. Only the difference between two moments means something. */
  get now(): number {
    const clock = this.clock(), { tick } = this.node.tree
    return clock ? clockAt(clock, tick) : tick
  }
  /** How many ticks its turn in the last tick of the match took. It is 1 without a scale, and 0 while time stands still or between two turns. */
  get pace(): number {
    const clock = this.clock()
    return clock ? stepIn(clock, this.node.tree.tick) : 1
  }
  /** How fast it goes, also between its turns, as a body does. */
  get rate(): number {
    return this.clock()?.pace ?? 1
  }
  /** How much of it has gone by since the last turn. */
  get lag(): number {
    const clock = this.clock()
    return clock ? lagAt(clock, this.node.tree.tick) : 0
  }
  /** The same for something that has yet to do what it does in this tick. That tick has not gone by for it. */
  since(had: boolean): number {
    const { pace } = this
    return had || pace === 0 ? this.lag : exact(pace - this.rate)
  }
  /** Up to when something has gone on that does so at the turns. `had` says whether it has done what it does in this tick. */
  done(had: boolean): number {
    return exact(this.now - this.lag - (had ? 0 : this.pace))
  }
}

export const timeOf = (node: Live) => node.time ??= new Time(node, false)
export const timeAround = (node: Live) => node.timeAround ??= new Time(node, true)
/** The time of what a node declares right now, which is that around it in `Node.unscaled`. */
export const timeIn = (node: Live) => node.apart ? timeAround(node) : timeOf(node)

/** Let `Node.delta` answer in something for the time of the node, or for that around it, whoever runs it. */
export const inTime = (node: Live, apart: boolean, run: Run): Run => Effect.suspend(() => {
  const { tree } = node, before = tree.apart
  if ((before === node) === apart) return run
  tree.apart = apart ? node : undefined
  return Effect.ensuring(run, Effect.sync(() => { tree.apart = before }))
})

/** Let `Node.delta` answer in what a tick runs for the time of what declares it, which is that around the node in `Node.unscaled`. */
export const timed = (node: Live, run: Run): Run => node.apart ? inTime(node, true, run) : run

/** Run something in each tick in which time goes on for what declares it. */
export function paced(node: Live, run: Run) {
  const time = timeIn(node), own = timed(node, run)
  // What a page does here follows from a prediction when its time does.
  node.process(node.tree.page ? Effect.suspend(() => (time.clock(), own)) : own, time)
}

/** Seconds that go by for a node in one tick of the match. While it is made that is a whole tick, whenever that is. */
export function deltaOf(node: Live): number {
  const { tree } = node
  if (!node.shape) return tree.dt
  const time = tree.apart === node ? timeAround(node) : timeOf(node), { pace } = time, clock = time.clock()
  if (!clock || clock.every === 1) return tree.dt * pace
  // One that joined between two turns was not there for all of its first one.
  const { at } = bornOf(node)
  return tree.dt * (at === undefined ? pace : Math.min(pace, exact(clockAt(clock, tree.tick) - at)))
}

/** How fast time goes for whoever asks, also between two turns. While a node is made it goes as fast as the match. */
export function rateOf(node: Live): number {
  if (!node.shape) return 1
  return (node.tree.apart === node ? timeAround(node) : timeOf(node)).rate
}

/** How many ticks a node goes on in one tick of what is around it. */
export function paceAt(around: number, scale: number): number {
  if (!(scale >= 0 && scale < Infinity)) throw new RangeError(`Time cannot go at ${scale}. A time scale is 0 or more`)
  return exact(around * scale)
}
