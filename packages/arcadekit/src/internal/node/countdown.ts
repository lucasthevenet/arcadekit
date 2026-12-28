/** Something that a node does later. */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import { jsonOf } from "../json.js"
import { cellOf } from "./cell.js"
import { partsIn, secondsOf, stepOf, type Timed, timeOf, whole } from "./clock.js"
import { type Clocked, Countdown, type Live, recallClock, type Run } from "./tree.js"

/** Declare a countdown of the node that is being made. It goes by the clock of `by`. */
export function countdownOf(node: Live, by: Timed, run: Run, { duration = 0, every = false, started = false }: {
  readonly duration?: Duration.Input
  readonly every?: boolean
  readonly started?: boolean
} = {}) {
  const { tree } = node
  const from = (time: Duration.Input): Countdown => {
    const parts = partsIn(tree, time), since = timeOf(by)
    return { since, due: since + parts, every: every ? parts : 0 }
  }
  const cell = cellOf<Countdown>(node, started ? from(duration) : null, jsonOf(Countdown), {
    name: "Timer", of: now => now && { left: (now.due - timeOf(by)) / whole, every: now.every / whole }
  })
  const timer: Clocked = { node, by, cell: cell.at, run }
  node.timers.push(timer)
  return {
    start: (time = duration) => Effect.suspend(() => cell.set(from(time))),
    stop: cell.set(null),
    left: Effect.map(cell.get, now => {
      if (!now) return 0
      recallClock(by)
      const time = timeOf(by)
      // Until the timers of a tick have run, one that was running before still has all of that tick ahead of it.
      const ahead = tree.beat && timer.turn !== tree.beat && now.since !== time ? stepOf(by) : 0
      return secondsOf(tree, Math.max(0, now.due - time + ahead))
    })
  }
}
