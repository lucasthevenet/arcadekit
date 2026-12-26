import type { Course } from "../road/courses.ts"
import { mix } from "../road/road.ts"
import type { CarState, Moving, PropState, RiderState } from "../world/scene.ts"
import type { Car, Prop, Rider, RideState } from "./contract.ts"

type Blended = "s" | "u" | "v" | "vu" | "steer" | "tuck" | "slide" | "carve" | "strain" | "sway"

const second = 60
/** Nothing on the road moves this far in one tick. What does was put there, and must not fly across the picture. */
const leap = 2.5

/** One rider between two ticks. Both riders see the same interpolated clock. */
export function riderAt(then: Rider, now: Rider, t: number, clock: number): RiderState {
  const read = (key: Blended) => mix(then[key], now[key], t)
  return {
    s: read("s"),
    u: read("u"),
    v: read("v"),
    vu: read("vu"),
    steer: read("steer"),
    tuck: read("tuck"),
    slide: read("slide"),
    side: now.side,
    carve: read("carve"),
    strain: read("strain"),
    sway: read("sway"),
    fallen: now.fallen && mix(then.fallen?.ticks ?? 0, now.fallen.ticks, t) / second,
    cause: now.fallen && now.fallen.cause,
    finished: now.finished === null ? null : Math.max(0, clock - now.finished)
  }
}

const previous = <T extends Car | Prop>(then: T | undefined, now: T) =>
  then && then.id === now.id && Math.abs(then.s - now.s) < leap ? then : now

export function carAt(then: Car, now: Car, t: number): CarState {
  const from = previous(then, now)
  return {
    id: now.id,
    s: mix(from.s, now.s, t),
    u: mix(from.u, now.u, t),
    v: mix(from.v, now.v, t),
    direction: now.direction,
    paint: now.paint,
    brake: mix(from.brake, now.brake, t)
  }
}

export function propsAt(then: readonly Prop[], now: readonly Prop[], t: number): readonly PropState[] {
  return now.map(prop => {
    const { id, kind, size, s, u, y, spin } = prop
    if (prop.resting) return { id, kind, size, s, u, y, spin }
    const from = previous(then.find(other => other.id === id), prop)
    return {
      id, kind, size,
      s: mix(from.s, s, t),
      u: mix(from.u, u, t),
      y: mix(from.y, y, t),
      spin: mix(from.spin, spin, t)
    }
  })
}

/** The same picture for a story that runs the rules without the page. */
export function sceneOf(now: RideState, course: Course, then = now, t = 1): Moving {
  const clock = mix(then.clock, now.clock, t)
  return {
    course,
    player: riderAt(then.player, now.player, t, clock),
    rival: riderAt(then.rival, now.rival, t, clock),
    cars: now.cars.map(car => carAt(then.cars.find(other => other.id === car.id) ?? car, car, t)),
    props: propsAt(then.props, now.props, t),
    works: now.event?.kind === "works" ? now.event.start : null,
    pace: mix(then.pace, now.pace, t)
  }
}
