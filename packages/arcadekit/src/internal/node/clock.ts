/**
 * How far time has gone for a node.
 *
 * A node with a time scale has a clock, and the nodes below it go by that one until one of them has its own. It is a
 * straight line, which is written when a scale changes and never in between. What takes time keeps the moment of its clock
 * at which it began or is due, so nobody has to tell it that the scale has changed.
 */
import * as Duration from "effect/Duration"
import * as Schema from "effect/Schema"
import type { Live, Tree } from "./tree.js"

/** The parts of a tick. All moments are whole numbers of them, so halves, thirds, sevenths and percents add up without a rest. */
export const whole = 504_000

const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
/** A clock was `at` when tick `since` was over, and goes on by `rate` in each tick after that. All but `since` are parts. */
export type Line = typeof Line.Type
export const Line = Schema.Struct({
  at: natural, since: natural, rate: natural,
  /** How far it went in tick `since`, which had begun when the scale changed. */
  last: natural
})

/** The clock of a node that has a time scale. Only what its cells hold ever changes in a match. */
export interface Clock {
  readonly node: Live
  /** The cell with its `Line`. */
  readonly line: number
  /** For each scale of the node, the cell that says what was set, and the one that says what holds for a while. */
  readonly causes: { readonly given: number; readonly held: number }[]
  /** The clock that this one is part of. Without one that is the match, or the page. */
  around: Clock | undefined
}

/** Something that goes by a clock, such as a node. */
export type Timed = Pick<Live, "tree" | "clock">

export const lineOf = ({ node, line }: Clock) => node.cells[line] as Line

/** The moment it is. It stays the same all through a tick. */
export function timeOf({ tree, clock }: Timed): number {
  if (!clock) return tree.tick * whole
  const { at, since, rate } = lineOf(clock)
  return at + (tree.tick - since) * rate
}

/** How far this tick goes, which is zero while time stands still. It stays the same all through a tick too. */
export function stepOf({ tree, clock }: Timed): number {
  if (!clock) return whole
  const { since, rate, last } = lineOf(clock)
  return tree.tick === since ? last : rate
}

/** The moment that the display shows. While a page is drawn, that is on its way from the last tick to this one. */
export const shownOf = (node: Timed) => timeOf(node) - (1 - node.tree.alpha) * stepOf(node)

/** A duration in parts. Anything that takes time takes one tick or more. */
export function partsIn({ dt }: Tree, duration: Duration.Input): number {
  const parts = Math.max(1, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(duration)) / dt)) * whole
  if (!Number.isSafeInteger(parts)) throw new RangeError("A timer needs an end")
  return parts
}

/** Parts as seconds. */
export const secondsOf = ({ dt }: Tree, parts: number) => parts / whole * dt
