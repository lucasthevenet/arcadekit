import { Node } from "arcadekit"
import { Effect } from "effect"
import type { Course } from "../road/courses.ts"
import { Advised, Ride, Warned, type Moved, type Rider } from "./contract.ts"
import { planOf } from "./plans.ts"
import { gripOf } from "./skate.ts"

/** The bend that this pose will not hold is over at this metre, or null while there is none within a second. */
function trouble(course: Course, r: Rider, warned: number) {
  if (r.slide > 0.5) return null
  for (const seconds of [0.45, 0.7, 0.95]) {
    let s = r.s + r.v * seconds
    const need = r.v * r.v * Math.abs(course.road.curvature(s))
    if (s < warned || need < 1.12 * gripOf(r.tuck, 0, need)) continue
    while (s < course.finish && Math.abs(course.road.curvature(s)) > 0.004) s += 4
    return s
  }
  return null
}

/** Warns the player of a bend, and tells a beginner what to try next. */
export class Coach extends Node.Service<Coach>()("Coach", {
  make: Effect.fnUntraced(function* () {
    /** No bend before this metre is warned about again. */
    const warned = yield* Node.state(0)
    yield* Node.connect(
      Effect.map(Ride, ride => ride.moved),
      Effect.fnUntraced(function* ({ was }: Moved) {
        const { course, beginner, ...ride } = yield* Ride
        const player = yield* ride.player
        if (player.fallen || player.finished !== null) return
        const bend = trouble(course, player, yield* warned.get)
        if (bend !== null) {
          yield* warned.set(bend)
          yield* Node.announce(new Warned())
        }
        if (!beginner) return
        const { hints } = planOf(course)
        const crosses = (metre: number) => was.player.s < metre && player.s >= metre
        if (crosses(hints.tuck) && player.tuck < 0.5) yield* Node.announce(new Advised({ what: "tuck" }))
        if (crosses(hints.slide) && (yield* ride.tally).run.metres === 0) {
          yield* Node.announce(new Advised({ what: "slide" }))
        }
      })
    )
  })
}) {}
