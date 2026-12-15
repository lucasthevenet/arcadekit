import { finite } from "../math/internal.js"
import * as Vec2 from "../math/Vec2.js"

type Point = Vec2.Vec2

function nonnegative(value: number) {
  if (finite(value) < 0) throw new RangeError("Expected a nonnegative speed or distance")
  return value
}

/** Desired velocity toward a target, or zero at the target. */
export function seek(position: Point, target: Point, speed: number): Point {
  return Vec2.scale(Vec2.normalize(Vec2.subtract(target, position)), nonnegative(speed))
}

/** Reduce desired speed linearly inside the slowing radius. */
export function arrive(position: Point, target: Point, speed: number, radius: number): Point {
  if (finite(radius) <= 0) throw new RangeError("Expected a positive slowing radius")
  return seek(position, target, nonnegative(speed) * Math.min(1, Vec2.distance(position, target) / radius))
}

export interface Progress {
  readonly position: Point
  /** Index of the next waypoint. Equals path.length at the destination. */
  readonly next: number
  readonly arrived: boolean
}

/** Move a kinematic agent by up to distance, carrying unused travel around corners. */
export function follow(position: Point, path: readonly Point[], next: number, distance: number): Progress {
  if (!Number.isSafeInteger(next) || next < 0 || next > path.length) throw new RangeError("Invalid waypoint index")
  nonnegative(distance)
  let at = Vec2.make(position.x, position.y)
  while (next < path.length) {
    const target = path[next]!
    const length = finite(Vec2.distance(at, target))
    if (length > distance) {
      if (distance > 0) at = Vec2.lerp(at, target, distance / length)
      break
    }
    distance -= length
    at = Vec2.make(target.x, target.y)
    next++
  }
  return Object.freeze({ position: at, next, arrived: next === path.length })
}
