/**
 * How time goes in a node. Everything that takes time counts ticks of its own node, which are those of the match unless a
 * node above says otherwise with `Node.timeScale`. Then a tick of the match is only a part of one, or several.
 */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { recall } from "./tree.js"
import type { Countdown, Live, Run, Tree } from "./tree.js"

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
 */
export type Clock = typeof Clock.Type
export const Clock = Schema.Struct({ at: Ticks, since: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), pace: Ticks })

const match: Clock = Object.freeze({ at: 0, since: 0, pace: 1 })

/** Where a clock is after a tick of the match. The parts are multiplied as whole numbers, so nothing is lost. */
export const clockAt = ({ at, since, pace }: Clock, tick: number): number =>
  exact(at + Math.round(pace * parts) * (tick - since) / parts)

/** What a node declared about its time: the cell of its clock, and what says how fast it goes. */
export interface Scaled {
  readonly cell: number
  readonly scales: Run<number>[]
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
  /** The clock itself. That of the match says nothing of when somebody asks for it. */
  get line(): Clock {
    return this.clock() ?? match
  }
  private clock(): Clock | undefined {
    const { node } = this
    let { keeper } = this
    if (keeper === undefined) {
      keeper = (this.around ? keeperAround(node) : keeperOf(node)) ?? null
      if (node.tree.making === 0) this.keeper = keeper
    }
    if (keeper === null) return undefined
    const { cell } = keeper.scaled!
    recall(keeper, cell)
    return keeper.cells[cell] as Clock
  }
  /** The ticks that have gone by. Only the difference between two moments means something. */
  get now(): number {
    const clock = this.clock()
    const { tick } = this.node.tree
    return clock ? clockAt(clock, tick) : tick
  }
  /** How many ticks the last tick of the match was, which is 1 without a scale and 0 while time stands still. */
  get pace(): number {
    return this.clock()?.pace ?? 1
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
export function paced(node: Live, run: Run): Run {
  const time = timeIn(node), own = timed(node, run)
  return Effect.suspend(() => time.pace === 0 ? Effect.void : own)
}

/** Seconds that go by for a node in one tick of the match. While it is made that is a whole tick, whenever that is. */
export function deltaOf(node: Live): number {
  const { tree } = node
  if (!node.shape) return tree.dt
  return tree.dt * (tree.apart === node ? timeAround(node) : timeOf(node)).pace
}

/** How many ticks a node goes on in one tick of what is around it. */
export function paceAt(around: number, scale: number): number {
  if (!(scale >= 0 && scale < Infinity)) throw new RangeError(`Time cannot go at ${scale}. A time scale is 0 or more`)
  return exact(around * scale)
}

/** What a countdown is after some more ticks at one pace, when nothing starts or stops it. */
export function later(now: Countdown, pace: number, ticks: number): Countdown {
  let at = now
  for (let i = 0; i < ticks && at && pace > 0; i++) {
    const { left, every }: NonNullable<Countdown> = at
    if (left > pace) at = { left: exact(left - pace), every }
    else if (every === 0) at = null
    else {
      let ago = exact(pace - left)
      while (ago >= every) ago = exact(ago - every)
      at = { left: exact(every - ago), every }
    }
  }
  return at
}
