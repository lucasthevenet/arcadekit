import { mix, place, smooth, type Road } from "../../road/road.ts"
import { add, dot, scale, sub, unit, type Vec } from "../mesh.ts"
import type { CarState, RiderState } from "../scene.ts"
import { solidsOf } from "./solids.ts"
import { turned, undo, type Turn } from "./turn.ts"

/** The side of whatever a rider has beside him, a car or somebody else, in the frame of his ride. */
export interface Wall {
  /** The way out of it, and how far along that way the side is. */
  readonly out: Vec
  readonly side: number
  /** The way up and how far along it the top is. */
  readonly up: Vec
  readonly top: number
  /** The way back along it, its middle on that way and half of its length. */
  readonly back: Vec
  readonly middle: number
  readonly half: number
  /** Metres by which the wall stands back for each metre before and behind it. */
  readonly slope: number
}

/** Metres along the road and across it within which a car matters. */
const near = { along: 16, across: 2.6 }
/** A body needs time to make room, so the wall of a car that comes closes in at this many metres a second. */
const closes = 1.5
/** Whoever comes out from behind something has its side beside him little by little, until he is `clear` metres aside. */
const emerging = (aside: number, clear: number) => 3 * Math.max(0, clear - aside)
const slopeAt = (speed: number) => closes / Math.max(closes, Math.abs(speed))

/** Two riders side by side share the room between them. Whoever slides takes more of it. */
function neighbour(road: Road, at: Vec, back: Turn, rider: RiderState, other: RiderState): readonly Wall[] {
  if (other.fallen || Math.abs(other.s - rider.s) > 4) return []
  const [x, , z] = turned(back, sub(place(road, other.s, other.u), at))
  const wide = Math.abs(x)
  const share = (1 + rider.slide) / (2 + rider.slide + other.slide)
  return [{
    out: [-Math.sign(x), 0, 0], side: -share * wide - emerging(wide, 0.45),
    up: [0, 1, 0], top: Infinity, back: [0, 0, 1], middle: z, half: 0.5, slope: slopeAt(rider.v - other.v)
  }]
}

/** What is beside a rider, who is `at` a place and turned with his ride. */
export function wallsOf(
  road: Road, at: Vec, turn: Turn, rider: RiderState, cars: readonly CarState[], other: RiderState | null
): readonly Wall[] {
  const back = undo(turn)
  const sides = cars.flatMap(car => {
    const off = rider.u - car.u
    if (Math.abs(car.s - rider.s) > near.along || Math.abs(off) > near.across) return []
    const slope = slopeAt(rider.v - car.v * car.direction)
    return solidsOf(road, [car], []).flatMap((box): readonly Wall[] => {
      if (box.kind !== "box") return []
      const middle = turned(back, sub(box.at, at))
      const [right, up, along] = box.axes.map(axis => turned(back, axis)) as [Vec, Vec, Vec]
      const out = scale(right, Math.sign(off * right[0]))
      const behind = dot(along, middle)
      // A car further off comes along the bend of the road, not straight on.
      const far = smooth(0, 4, Math.abs(behind) - box.half[2])
      return [{
        out, side: mix(dot(out, middle), -Math.abs(off), far) + box.half[0] - emerging(Math.abs(off), box.half[0] + 0.2),
        up, top: dot(up, middle) + box.half[1], back: along, middle: behind, half: box.half[2], slope
      }]
    })
  })
  return other ? [...sides, ...neighbour(road, at, back, rider, other)] : sides
}

/** How far a ball is behind the line of a wall, whatever its height: something below 0 when it is clear of it. */
export const past = ({ out, side, back, middle, half, slope }: Wall, p: Vec, radius: number) =>
  side + radius - dot(out, p) - slope * Math.max(0, Math.abs(dot(back, p) - middle) - half)
/** The same for a ball that may also be over the car. One that only dips into the edge of the top needs little room. */
export const sunk = (wall: Wall, p: Vec, radius: number) =>
  Math.max(0, Math.min(past(wall, p, radius), 3 * (wall.top + radius - dot(wall.up, p))))

/** The end of a limb after it has turned about its root just as far as the walls ask for. */
export function yielded(walls: readonly Wall[], root: Vec, end: Vec, radius: number): Vec {
  let limb = sub(end, root)
  const long = Math.hypot(...limb)
  for (const wall of walls) {
    const deep = past(wall, add(root, limb), radius)
    if (deep <= 0) continue
    const into = dot(limb, wall.out)
    const out = Math.min(long, into + deep)
    const beside = sub(limb, scale(wall.out, into))
    // An arm that points straight at the wall comes down.
    const along = unit(add(beside, scale(wall.up, -1e-3)))
    limb = add(scale(wall.out, out), scale(along, Math.sqrt(long * long - out * out)))
  }
  return add(root, limb)
}
