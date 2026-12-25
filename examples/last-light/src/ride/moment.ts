import type { Course } from "../road/courses.ts"
import type { CarState, PropState, RiderState, SceneState } from "../world/scene.ts"
import type { RideState } from "./contract.ts"

/** Reads one number of the ride between the last two ticks, as the view helper does. */
export type Lerp = (pick: (m: RideState) => number) => number

type Blended = "s" | "u" | "v" | "vu" | "steer" | "tuck" | "slide" | "carve" | "strain" | "sway"

const second = 60
/** Nothing on the road moves this far in one tick. What does was put there, and must not fly across the picture. */
const leap = 2.5

/**
 * What the picture shows between two ticks. `now` is the newest state, and `ride` changes whenever a ride starts again.
 * A state that is not the tick before `now` belongs to another ride, so nothing is blended with it.
 */
export function sceneOf(lerp: Lerp, now: RideState, course: Course, ride: string): SceneState {
  const close = (m: RideState) => m.ticks === now.ticks || m.ticks === now.ticks - 1
  const between = (pick: (m: RideState) => number) => lerp(m => pick(close(m) ? m : now))

  function rider(name: "player" | "rival"): RiderState {
    const r = now[name]
    const read = (key: Blended) => between(m => m[name][key])
    return {
      s: read("s"),
      u: read("u"),
      v: read("v"),
      vu: read("vu"),
      steer: read("steer"),
      tuck: read("tuck"),
      slide: read("slide"),
      side: r.side,
      carve: read("carve"),
      strain: read("strain"),
      sway: read("sway"),
      fallen: r.fallen && between(m => m[name].fallen?.ticks ?? 0) / second,
      cause: r.fallen && r.fallen.cause,
      finished: r.finished === null ? null : Math.max(0, between(m => m.clock) - r.finished)
    }
  }

  /** Blend one number of something that may not have been there a tick ago. */
  const follow = <T extends { readonly id: number; readonly s: number }>(
    list: (m: RideState) => readonly T[], one: T, key: { [K in keyof T]: T[K] extends number ? K : never }[keyof T]
  ) =>
    between(m => {
      const then = m === now ? one : list(m).find(other => other.id === one.id)
      return Number((then && Math.abs(then.s - one.s) < leap ? then : one)[key])
    })

  return {
    course,
    ride,
    player: rider("player"),
    rival: rider("rival"),
    cars: now.cars.map((car): CarState => ({
      id: car.id,
      s: follow(m => m.cars, car, "s"),
      u: follow(m => m.cars, car, "u"),
      v: follow(m => m.cars, car, "v"),
      direction: car.direction,
      paint: car.paint,
      brake: follow(m => m.cars, car, "brake")
    })),
    props: now.props.map((prop): PropState => {
      const same = { id: prop.id, kind: prop.kind, size: prop.size }
      if (prop.resting) return { ...same, s: prop.s, u: prop.u, y: prop.y, spin: prop.spin }
      return {
        ...same,
        s: follow(m => m.props, prop, "s"),
        u: follow(m => m.props, prop, "u"),
        y: follow(m => m.props, prop, "y"),
        spin: follow(m => m.props, prop, "spin")
      }
    }),
    pace: between(m => m.pace)
  }
}
