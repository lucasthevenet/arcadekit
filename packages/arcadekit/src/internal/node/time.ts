/** How time is counted in a node: in ticks, which can go by faster or slower for it and all below it. */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { jsonOf } from "../json.js"
import { cellOf } from "./cell.js"
import { type Live, paceOf, pathOf, reach, recall, type Run, type Tree, within } from "./tree.js"

/** A duration in ticks of this tree. Anything that takes time takes one tick or more. */
export function ticksIn({ dt }: Pick<Tree, "dt">, duration: Duration.Input): number {
  const ticks = Math.max(1, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(duration)) / dt))
  if (!Number.isSafeInteger(ticks)) throw new RangeError("A timer needs an end")
  return ticks
}

/** A moment or a stretch in the time of a node, in ticks. It is a whole number for as long as no scale is in play. */
export const Ticks = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** The time of the node was `at` at tick `since`, and has gone on from there by `step` with each tick. */
type Clock = typeof Clock.Type
const Clock = Schema.Struct({ at: Ticks, since: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), step: Ticks })

/**
 * A tick stands for a multiple of this. Sums and products of such numbers are exact, so every machine and every replay
 * counts the same and nothing drifts.
 */
const grain = 2 ** -24

/**
 * How many ticks this one stands for, for a node that asks. `make` runs again after a rollback, when that may be another
 * number, so it is always told that this is a whole one.
 */
export const stepFor = (node: Live) =>
  node.tree.making > 0 || node.tree.wiring !== undefined ? 1 : paceOf(node).step()

/** Give the node that is being made a time of its own. Gives how fast that goes, with the scales above counted in. */
export function scaled(node: Live, scale: number | Run<number>): Effect.Effect<number> {
  const { tree, parent } = node
  if (node.kind.mode) {
    throw new TypeError(`${pathOf(node)} is a mode, which goes by the time of its node. ` +
      "Scale the node itself, with an Effect that asks for the mode")
  }
  if (node.pace) {
    throw new TypeError(`${pathOf(node)} has a time scale already. Combine both in one Effect, or give a part of it a node of its own`)
  }
  const valid = (scale: number) => {
    if (scale >= 0 && scale < Infinity) return scale
    throw new RangeError(`${pathOf(node)} has a time scale of ${scale}, and it has to be 0 or more`)
  }
  const asked: Run<number> = Effect.isEffect(scale) ? Effect.map(scale, valid) : Effect.succeed(valid(scale))
  const above = () => parent ? paceOf(parent) : tree.pace
  // It goes on from the time above, so what was declared before this counts on.
  const cell = cellOf<Clock>(node, { at: above().now(), since: tree.tick, step: above().step() }, jsonOf(Clock))
  const clock = () => {
    recall(node, cell.at)
    return node.cells[cell.at] as Clock
  }
  const until = (tick: number) => {
    const { at, since, step } = clock()
    return at + (tick - since) * step
  }
  node.pace = {
    now: () => until(tree.tick), step: () => clock().step,
    begin: within(node, () => Effect.flatMap(asked, scale => {
      // Rounded up, ten steps of 0.1 are one tick or a hair more. A hair less would keep a timer waiting for a tick longer.
      const step = Math.ceil(above().step() * scale / grain) * grain, since = tree.tick - 1
      return step === clock().step ? Effect.void : cell.set({ at: until(since), since, step })
    }))
  }
  tree.paced = true
  // A tool names a cell by what the node offers of it.
  return node.reads[cell.at] = Effect.sync(() => {
    reach(node)
    return stepFor(node)
  })
}
