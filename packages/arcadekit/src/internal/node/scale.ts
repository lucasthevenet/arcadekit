/** What changes how fast time passes for a node and all below it. */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { jsonOf } from "../json.js"
import { cellOf, type Heard, signalOf } from "./cell.js"
import { type Clock, Line, lineOf, stepOf, timeOf, type Timed, whole } from "./clock.js"
import { countdownOf } from "./countdown.js"
import { Channel, type Live, mark, pathOf, touch } from "./tree.js"

const most = 100
const Scale = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: most }))

/** How fast time passes for a node and all below it. */
export interface TimeScale {
  /** The scale that counts from the next tick on. While there is a `hold`, it is that of the hold. */
  readonly get: Effect.Effect<number>
  /** Change it until it is changed again. This ends a `hold`. */
  readonly set: (scale: number) => Effect.Effect<void>
  /**
   * Change it for a while, and then go back to what was `set`. The time around the node counts it, so it ends for a node
   * that stands still, and waits while a node above stands still. Another `hold` takes its place, also a shorter one.
   */
  readonly hold: (scale: number, duration: Duration.Input) => Effect.Effect<void>
  /** Seconds until the `hold` is over, and zero without one. */
  readonly left: Effect.Effect<number>
  /** A `hold` came to its end. One that was replaced, or ended by `set`, does not say so. */
  readonly over: Heard<void>
}

export function scaleOf(node: Live, scale: number): TimeScale {
  const checked = (scale: number) => {
    if (scale >= 0 && scale <= most) return scale
    throw new RangeError(`The time scale of ${pathOf(node)} is ${scale}. It goes from 0 to ${most}`)
  }
  const clock = clockOf(node)
  const given = cellOf(node, checked(scale), jsonOf(Scale))
  const held = cellOf<number | null>(node, null, jsonOf(Schema.NullOr(Scale)), { name: "Hold" })
  clock.causes.push({ given: given.at, held: held.at })
  const over = signalOf<void>(new Channel({ node, at: node.signals++ }))
  const count = Effect.sync(() => retime(node))
  // By its own clock, a node that stands still would never go on.
  const around: Timed = { tree: node.tree, get clock() { return clock.around } }
  const hold = countdownOf(node, around, Effect.all([held.set(null), count, over.emit()], { discard: true }))
  retime(node)
  const get = Effect.flatMap(held.get, now => now === null ? given.get : Effect.succeed(now))
  // A tool names a cell by what the node offers of it.
  node.reads[given.at] = get
  return {
    get,
    set: scale => Effect.suspend(() => Effect.all([given.set(checked(scale)), held.set(null), hold.stop, count], { discard: true })),
    hold: (scale, duration) => Effect.suspend(() => Effect.all([held.set(checked(scale)), hold.start(duration), count], { discard: true })),
    left: hold.left, over
  }
}

/** The clock of a node, which starts at the moment of the one it went by so far. */
function clockOf(node: Live): Clock {
  const around = node.clock
  if (around?.node === node) return around
  const line = cellOf<Line>(node, { at: timeOf(node), since: node.tree.tick, rate: rateOf(around), last: stepOf(node) }, jsonOf(Line), {
    name: "Time scale", of: ({ rate }) => rate / whole
  })
  const clock: Clock = { node, line: line.at, causes: [], around }
  // `make` may have added nodes before it.
  const take = (at: Live) => {
    if (at.clock !== around) {
      at.clock!.around = clock
      return
    }
    at.clock = clock
    at.children.forEach(take)
  }
  take(node)
  return clock
}

const rateOf = (clock: Clock | undefined) => clock ? lineOf(clock).rate : whole

/** Work out how fast time passes in and below a node from the next tick on. Only a clock that this changes is written. */
function retime(node: Live) {
  const { tree } = node, unsure = (of: Live, at: number) => of.guesses?.has(at) === true
  const visit = (at: Live) => {
    if (at.freed) return
    const { clock } = at
    if (clock?.node === at) {
      const { line, causes, around } = clock
      const factors = causes.map(({ given, held }) => (at.cells[held] ?? at.cells[given]) as number)
      const rate = rateOf(around) === 0 || factors.includes(0) ? 0
        : Math.min(most * whole, Math.max(1, Math.round(rateOf(around) * factors.reduce((all, one) => all * one, 1))))
      // One thing that it follows from is enough to make it a prediction.
      const guess = tree.guess || around !== undefined && unsure(around.node, around.line) ||
        causes.some(({ given, held }) => unsure(at, given) || unsure(at, held))
      const changes = rate !== lineOf(clock).rate
      if (changes || !guess) mark(at, line, guess)
      if (changes) {
        touch(at)
        at.cells[line] = { at: timeOf(at), since: tree.tick, rate, last: stepOf(at) } satisfies Line
      }
    }
    at.children.forEach(visit)
  }
  visit(node)
}
