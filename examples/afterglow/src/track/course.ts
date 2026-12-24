/**
 * The words a course is written in.
 *
 * A course is a closed list of knots. A smooth curve runs through them, and everything beside the road, such as a boost
 * pad, names the knot it stands at. Moving a knot therefore moves what belongs to it.
 */
import { Schema } from "effect"
import { Scalar, Vec3 } from "arcadekit/math"

export const CourseId = Schema.Literals(["halcyon", "umbra"])
export type CourseId = typeof CourseId.Type

export interface Knot {
  readonly at: Vec3.Vec3
  /** Metres from rail to rail. */
  readonly width: number
  /** Which way is up here. Left out, the road stays level and banks into its corners. */
  readonly up?: Vec3.Vec3
}

/** A spot on the road: knot 4.5 is halfway from knot 4 to knot 5, and `offset` is metres right of the centre line. */
export interface Spot {
  readonly knot: number
  readonly offset: number
}

/** A stretch of road between two knots. */
export type Stretch = readonly [from: number, to: number]

export interface Course {
  readonly id: CourseId
  readonly name: string
  readonly knots: readonly Knot[]
  /** Pads that throw a craft forward. */
  readonly pads: readonly Spot[]
  /** Lanes that refill the reactor. */
  readonly chargers: readonly { readonly along: Stretch; readonly offset: number }[]
  /** Stretches under a ribbed roof of light. */
  readonly tunnels: readonly Stretch[]
  /** Knots at which a giant ring stands around the road. */
  readonly halos: readonly number[]
}

export const knot = (x: number, y: number, z: number, width = 30): Knot => ({ at: Vec3.make(x, y, z), width })

/**
 * A vertical loop entered at `x, y, z`. `heading` is the compass angle of the entry in degrees, where 0 looks down -z
 * and 90 looks down +x. The road leaves `shift` metres to the right of where it came in, so it clears itself.
 */
export function loop(x: number, y: number, z: number, heading: number, radius: number, shift: number, width = 30): Knot[] {
  const angle = Scalar.radians(heading)
  const forward = Vec3.make(Scalar.sin(angle), 0, -Scalar.cos(angle))
  const right = Vec3.cross(forward, Vec3.unitY)
  const centre = Vec3.make(x, y + radius, z)
  return Array.from({ length: 9 }, (_, eighth) => {
    const turn = Scalar.radians(eighth * 45)
    const out = Vec3.subtract(Vec3.scale(forward, Scalar.sin(turn)), Vec3.scale(Vec3.unitY, Scalar.cos(turn)))
    return {
      at: Vec3.add(Vec3.add(centre, Vec3.scale(out, radius)), Vec3.scale(right, shift * eighth / 8)),
      up: Vec3.scale(out, -1),
      width
    }
  })
}

/**
 * A spiral entered at `x, y, z`, `turn` degrees around and `rise` metres up or down. A positive turn goes right.
 * `heading` reads as it does for a loop.
 */
export function helix(
  x: number, y: number, z: number, heading: number, radius: number, turn: number, rise: number, width = 30
): Knot[] {
  const side = turn < 0 ? -1 : 1, steps = Math.round(Math.abs(turn) / 45)
  const rightOf = (degrees: number) => {
    const angle = Scalar.radians(degrees)
    return Vec3.make(Scalar.cos(angle), 0, Scalar.sin(angle))
  }
  const centre = Vec3.add(Vec3.make(x, y, z), Vec3.scale(rightOf(heading), side * radius))
  return Array.from({ length: steps + 1 }, (_, step) => {
    const out = Vec3.scale(rightOf(heading + turn * step / steps), -side * radius)
    return { at: Vec3.add(Vec3.add(centre, out), Vec3.make(0, rise * step / steps, 0)), width }
  })
}

/** A full roll to the right along a straight line, with a knot every 45 degrees. */
export function corkscrew(from: Vec3.Vec3, to: Vec3.Vec3, width = 30): Knot[] {
  const forward = Vec3.normalize(Vec3.subtract(to, from))
  const right = Vec3.normalize(Vec3.cross(forward, Vec3.unitY))
  const up = Vec3.cross(right, forward)
  return Array.from({ length: 9 }, (_, eighth) => {
    const roll = Scalar.radians(eighth * 45)
    return {
      at: Vec3.lerp(from, to, eighth / 8),
      up: Vec3.add(Vec3.scale(up, Scalar.cos(roll)), Vec3.scale(right, Scalar.sin(roll))),
      width
    }
  })
}
