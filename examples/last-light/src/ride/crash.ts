import { mix, smooth } from "../road/road.ts"
import { frailty } from "./contact.ts"
import type { Car, Face, Rider } from "./contract.ts"
import { drift, fall, seen, slowest } from "./skate.ts"
import { carBody, riderBody } from "./traffic.ts"

/** Whoever only brushes a corner by this much slides along the side. */
const corner = 0.12
/** Metres a second that bring a rider down: into either end of a car, and across into its side. */
const limits = { end: 4, side: 2.4 }
/** Ticks a rider has to be clear of a car before he can bump into it once more. Until then he leans on it. */
const clear = 60
/** What scraping along a car costs, in m/s². */
const scrape = 5
/** Metres a second at which the board of a rider who leans on a car goes on towards it. */
const settles = 0.6
/** Metres by which a board or a hand gets out of a car in one tick. */
const yields = 0.05
/** Closer than this to an edge counts as on it. */
const hair = 1e-6

/** The body of a rider is never nearer to the middle of a car than this. */
const least = { along: carBody.long + riderBody.long, across: carBody.wide + riderBody.wide }
/** Half of a board that lies across the road, and how far out the hand on either side goes down beside it. */
const slid = { board: 0.48, left: 0.65, right: 0.55 }
/** The two touch from here on. A rider who slides takes more room, most of all where his hand is. */
function roomOf(r: Rider, car: Car) {
  const side = r.u < car.u ? 1 : -1
  const wide = r.side !== side ? slid.board : side < 0 ? slid.left : slid.right
  const reach = r.fallen ? riderBody.wide : mix(riderBody.wide, wide, r.slide)
  return { along: least.along, across: carBody.wide + reach }
}
const inside = (r: Rider, car: Car) => {
  const room = roomOf(r, car)
  return Math.abs(r.s - car.s) < room.along - hair && Math.abs(r.u - car.u) < room.across - hair
}

/** Metres to the side that the shoulder of a rider goes with each radian of his lean, upright and folded. */
const shoulder = { upright: 1.15, tucked: 0.5 }
const shoulderOf = (r: Rider) => mix(shoulder.upright, shoulder.tucked, r.tuck) * (1 - r.slide)
/** Metres by which he can pull it in, and a car passes him closely. */
const ducks = 0.18
/** How far a rider hangs over towards a car, beyond the room he takes when he stands. */
const overhang = (r: Rider, car: Car) => Math.max(0, r.lean * (car.u > r.u ? 1 : -1) * shoulderOf(r) - ducks)
/** A rider who leans touches a car before his board is near it, but only one that is level with his body. */
const leans = (r: Rider, car: Car) =>
  Math.abs(r.s - car.s) < carBody.long + 0.2 &&
  Math.abs(r.u - car.u) < roomOf(r, car).across + overhang(r, car) - hair

/** Which part of a car a rider met in this tick: the one between whose edges he came last. */
function faceOf(then: Rider, now: Rider, was: Car, car: Car): Face {
  const room = roomOf(now, car)
  const [ds, du] = [now.s - car.s, now.u - car.u]
  /** The share of the tick since he came between two edges. Whoever was well between them before came by the others. */
  const since = (before: number, after: number, half: number) =>
    Math.abs(before) < half - hair ? Infinity : (half - Math.abs(after)) / (Math.abs(before) - Math.abs(after))
  const ends = since(then.s - was.s, ds, room.along)
  const sides = since(then.u - was.u, du, room.across)
  if (sides <= ends || least.across - Math.abs(du) < corner) return "side"
  return ds * car.direction > 0 ? "front" : "back"
}

/** What sliding along the side of a car leaves of the speed of a body. */
const keeps = 0.98
/**
 * What a fall against a car makes of a rider: his speed along the road, and the one at which it throws him aside.
 * Whoever is before one of its ends is taken along, a corner may only knock him out of the way, and beside it he slides on.
 */
function thrown(then: Rider, r: Rider, was: Car, car: Car) {
  const along = car.v * car.direction
  const [ds, du] = [then.s - was.s, then.u - was.u]
  const before = Math.abs(ds) - carBody.long
  const past = { left: keeps * r.v, aside: 0 }
  if (before <= 0 || ds * (then.v - along) >= 0) return past
  const closing = Math.max(1, Math.abs(then.v - along))
  /** How much of him is in the way of the car when its end is level with him. His head hangs over the furthest. */
  const over = least.across - Math.abs(du) + (Math.max(0, -then.vu * Math.sign(du)) * before) / closing +
    1.5 * overhang(then, was)
  // A slider lies across the road, and no corner misses him.
  if (r.slide > 0.5 || over > 0.3) return { left: along, aside: 0 }
  const caught = smooth(0.05, 0.12, over)
  return { left: mix(past.left, Math.max(0, along), caught), aside: along < 0 ? 0.3 * closing * caught : 0 }
}

export interface Blow {
  readonly rider: Rider
  /** How hard it was, where 1 brings a rider down. */
  readonly hard: number
  /** False while he still leans on a car that he has bumped into before. */
  readonly fresh: boolean
}

/**
 * A rider runs into a car, or a car into him. He ends the tick at its side or its end and never in it, and either goes
 * down or loses some of his speed. `then` and `was` are the two a tick ago, `dt` later.
 */
export function meet(then: Rider, r: Rider, was: Car, car: Car, dt: number): Blow | null {
  if (!inside(r, car) && !leans(r, car)) return null
  const room = roomOf(r, car)
  const face = faceOf(then, r, was, car)
  const along = car.v * car.direction
  const fresh = then.leaned?.car !== car.id
  const leaned = { car: car.id, since: 0 }
  if (face === "side") {
    const away = r.u < car.u ? -1 : 1
    const gap = Math.abs(r.u - car.u)
    // The shoulder comes down on the car faster than the board comes near, unless it lies on it already.
    const swing = fresh ? Math.max(0, overhang(r, car) - overhang(then, was)) / dt : 0
    const closing = Math.max(0, 0.5 * swing - r.vu * away)
    // A car that comes the other way tears at whoever leans on it.
    const against = (closing * frailty(r) * (1 + Math.abs(r.v - along) / 60)) / limits.side
    // An end that takes his shoulder along shakes him, but he turns away with it and stays on his board.
    const caught = fresh && Math.abs(then.s - was.s) >= carBody.long + 0.2
      ? Math.min(0.95, (overhang(then, was) * Math.abs(r.v - along)) / 9)
      : 0
    const hard = Math.max(against, caught)
    const out = Math.max(gap, least.across - corner, Math.min(room.across, gap + yields))
    // What he leans on holds him up: he comes no nearer than his body straightens.
    const most = (Math.max(0, out - room.across) + ducks) / Math.max(shoulderOf(r), hair)
    const beside = { ...r, u: car.u + away * out, lean: -away * Math.min(-away * r.lean, most), leaned }
    if (hard >= 1) {
      const { left, aside } = thrown(then, r, was, car)
      const off = { ...beside, vu: away * Math.max(1 + 0.35 * closing, aside) }
      return { hard, fresh, rider: down(off, car, face, Math.abs(r.v - along), left) }
    }
    if (!fresh) {
      const vu = Math.max(gap > room.across ? -settles : 0, r.vu * away) * away
      return { hard, fresh, rider: { ...beside, v: Math.max(0, r.v - scrape * dt), vu } }
    }
    const rider = {
      ...beside, v: Math.max(0, r.v - 0.4 - 1.6 * hard), vu: away * (0.7 + 0.45 * closing),
      sway: Math.max(r.sway, 0.4 + 0.5 * hard), pushed: away
    }
    return { hard, fresh, rider }
  }

  const sign = r.s < car.s ? -1 : 1
  const closing = (along - r.v) * sign
  const at = { ...r, s: car.s + sign * room.along, leaned }
  const hard = closing / limits.end
  if (hard >= 1) {
    const { left, aside } = thrown(then, r, was, car)
    const off = aside > 0 ? { ...at, vu: r.u < car.u ? -aside : aside } : at
    return { hard, fresh, rider: down(off, car, face, closing, left) }
  }
  // Behind a car that stands he still rolls a little, or he could never steer around it.
  const held = { ...at, v: Math.max(slowest, along) }
  if (!fresh) return { hard, fresh, rider: held }
  return { hard, fresh, rider: { ...held, sway: Math.max(r.sway, 0.3 + 0.4 * hard), pushed: r.u < car.u ? -1 : 1 } }
}

/** One tick later. A rider who has kept clear of a car for long enough can bump into it again. */
export function forget(r: Rider): Rider {
  const { leaned } = r
  if (!leaned) return r
  return { ...r, leaned: leaned.since < clear ? { ...leaned, since: leaned.since + 1 } : null }
}

const down = (r: Rider, car: Car, face: Face, speed: number, left: number) =>
  fall(r, "car", { left, met: { car: car.id, face, speed } })

/** Whoever cannot get out of the way by himself is pushed `by` the cars he touches, along the road or to the side. */
export function shoved(r: Rider, cars: readonly Car[]): { readonly rider: Rider; readonly by: readonly Car[] } {
  const by: Car[] = []
  let { s, u, v } = r
  const settled = !r.fallen || r.fallen.ticks > seen
  /** The end or the side that he has just met is the one he stays at. */
  const met = settled ? undefined : r.fallen?.met?.face
  for (let round = 0; round < 6; round++) {
    const car = cars.find(c => inside({ ...r, s, u }, c))
    if (!car) break
    by.push(car)
    const [ds, du] = [s - car.s, u - car.u]
    const nearer = met ? met !== "side" : least.along - Math.abs(ds) < least.across - Math.abs(du)
    // Between two cars there is only one way out.
    if (round < 3 && nearer) {
      const sign = ds < 0 ? -1 : 1
      s = car.s + sign * least.along
      const along = car.v * car.direction
      if (settled && (along - drift(r)) * sign > 0) v = Math.max(0, along * (drift(r) < 0 ? -1 : 1))
    } else u = car.u + (du < 0 ? -1 : 1) * least.across
  }
  return { rider: { ...r, s, u, v }, by }
}
