import { Node } from "arcadekit"
import { Effect } from "effect"
import { MathUtils } from "three"
import { laps, length, turn } from "../race/course.ts"
import type { Craft, Flight, Race } from "../race/craft.ts"

const finish = laps * length
const pace = 36

// Integrate an exponential slowdown analytically. Every display frame can
// sample the lap directly, including after a long gap between frames.
export function paradeFlight(pilot: Flight, seconds: number): Flight {
  const excess = MathUtils.clamp(pilot.speed, pace, 95) - pace
  const decay = Math.exp(-seconds)
  const distance = finish + pace * seconds + excess * (1 - decay)
  const settle = MathUtils.smootherstep(seconds, 0, 2.4)
  const x = MathUtils.lerp(pilot.x, 1.6 * Math.sin(seconds * 0.47), settle)
  const lean = MathUtils.lerp(pilot.lean, MathUtils.clamp(22 * turn(distance + 10), -0.36, 0.36), settle)
  return { ...pilot, distance, x, lean, speed: pace + excess * decay, boost: 0, hit: 0, kick: 0 }
}

// Move the field in formation, preserving the gaps at the finish.
export function paradeRival(rival: Craft, pilot: Flight): Craft {
  return { ...rival, distance: rival.distance + (pilot.distance - finish), speed: pilot.speed }
}

// This clock belongs to the page. The match, results and saved replay all
// stop at the finish. Only the 3D descendants see these animated readings.
export const presentRace = Effect.fn(function* (race: Node.Observed<typeof Race>) {
  const elapsed = yield* Node.state(0)
  const motion = typeof window === "undefined" ? undefined : window.matchMedia("(prefers-reduced-motion: reduce)")
  yield* Node.frame(seconds =>
    Effect.gen(function* () {
      if (!motion?.matches && (yield* race.pilot).finished) yield* elapsed.update(t => t + seconds)
    })
  )
  return {
    ...race,
    clock: Effect.zipWith(race.clock, elapsed.get, (ticks, seconds) => ticks + 60 * seconds),
    pilot: Effect.zipWith(race.pilot, elapsed.get, (pilot, seconds) =>
      pilot.finished ? paradeFlight(pilot, seconds) : pilot
    ),
    contacts: Effect.flatMap(race.pilot, pilot => (pilot.finished ? Effect.succeed([]) : race.contacts))
  }
})
