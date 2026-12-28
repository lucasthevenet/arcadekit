import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { jsonOf } from "../json.js"
import { cellOf } from "./cell.js"
import { type Live, pathOf, recall, type Run, type Time, type Tree, within } from "./tree.js"

/** A duration in ticks of this tree. Anything that takes time takes one tick or more. */
export function ticksIn({ dt }: Pick<Tree, "dt">, duration: Duration.Input): number {
  const ticks = Math.max(1, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(duration)) / dt))
  if (!Number.isSafeInteger(ticks)) throw new RangeError("A timer needs an end")
  return ticks
}

/** A point in the time of a node, or a stretch of it. Under a scale it need not be a whole number of ticks. */
export const Ticks = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

type Pace = typeof Pace.Type
const Pace = Schema.Struct({ now: Ticks, step: Ticks })
/** Time goes by in whole parts of a tick this small. They add up exactly, so it never drifts. */
const parts = 65536

/**
 * Let time go by at a scale for a node and for all below it, also for what it added before. What this returns asks for the
 * scale of the tick that the node joins in.
 */
export function scaled(node: Live, scale: Run<number>): Run {
  if (node.scale) throw new TypeError(`${pathOf(node)} has a time scale already. Say all that changes it in one`)
  const { tree, time: before } = node
  /** That of the node above, which may get a scale after this one has. */
  const above = () => node.parent?.time ?? tree.time
  const cell = cellOf<Pace>(node, { now: before.now, step: before.step }, jsonOf(Pace))
  const pace = () => node.cells[cell.at] as Pace
  const time: Time = {
    get now() {
      recall(node, cell.at)
      return pace().now
    },
    get step() {
      recall(node, cell.at)
      return pace().step
    },
    get stopped() { return pace().step === 0 }
  }
  const give = (to: Live) => {
    if (to.time !== before) return
    if (to !== node && to.asked) throw new TypeError(`${pathOf(to)} asks for Node.delta while it is made, and ${pathOf(node)} changes it. Ask in a handler`)
    to.time = time
    to.children.forEach(give)
  }
  give(node)
  const ask = (joins: boolean) => Effect.flatMap(scale, by => cell.update(last => {
    // Rounded up, a third of the speed takes three times as long, and not a tick more.
    const step = Math.ceil(above().step * by * parts) / parts, next = last.now + step
    if (!(by >= 0 && Number.isSafeInteger(next * parts))) throw new RangeError(`${pathOf(node)} cannot have a time scale of ${by}`)
    const now = joins ? last.now : next
    return now === last.now && step === last.step ? last : { now, step }
  }))
  let joined = tree.restoring
  /** In the tick it joins in none of its time has gone by, but it goes at its own speed. That follows from the one above. */
  const join: Run = Effect.suspend(() => {
    if (joined) return Effect.void
    joined = true
    let at = node.parent
    while (at && !at.scale) at = at.parent
    return Effect.andThen(at?.scale?.join ?? Effect.void, within(node, () => ask(true)))
  })
  node.scale = { cell: cell.at, run: ask(false), join }
  return joined ? Effect.void : tree.later(() => join)
}
