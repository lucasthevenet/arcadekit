import { mix } from "../road/road.ts"
import { frailty } from "./contact.ts"
import type { Car, Face, Rider } from "./contract.ts"
import { fall, seen, slowest } from "./skate.ts"
import { carBody, riderBody } from "./traffic.ts"

/** Whoever only brushes a corner by this much slides along the side. */
const corner = 0.12
/** Metres a second that bring a rider down: into either end of a car, and across into its side. */
const limits = { end: 4, side: 2.4 }
/** Ticks a rider has to be clear of a car before he can bump into it once more. Until then he leans on it. */
const clear = 60
/** What scraping along a car costs, in m/s². */
const scrape = 5
/** Metres by which a board or a hand gets out of a car in one tick. */
const yields = 0.05
/** Closer than this to an edge counts as on it. */
const hair = 1e-6

/** The body of a rider is never nearer to the middle of a car than this. */
const least = { along: carBody.long + riderBody.long, across: carBody.wide + riderBody.wide }
/** Half of a board that lies across the road, and how far out the hand on either side goes down beside it. */
const slid = { board: 0.42, left: 0.65, right: 0.55 }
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
  if (!inside(r, car)) return null
  const room = roomOf(r, car)
  const face = faceOf(then, r, was, car)
  const along = car.v * car.direction
  const fresh = then.leaned?.car !== car.id
  const leaned = { car: car.id, since: 0 }
  if (face === "side") {
    const away = r.u < car.u ? -1 : 1
    const closing = Math.max(0, -r.vu * away)
    // A car that comes the other way tears at whoever leans on it.
    const hard = (closing * frailty(r) * (1 + Math.abs(r.v - along) / 60)) / limits.side
    const out = Math.max(least.across, Math.min(room.across, Math.abs(r.u - car.u) + yields))
    const beside = { ...r, u: car.u + away * out, leaned }
    if (hard >= 1) {
      const thrown = { ...beside, vu: away * (1 + 0.35 * closing) }
      return { hard, fresh, rider: down(thrown, car, face, Math.abs(r.v - along), r.v) }
    }
    if (!fresh) {
      return { hard, fresh, rider: { ...beside, v: Math.max(0, r.v - scrape * dt), vu: Math.max(0, r.vu * away) * away } }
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
  if (hard >= 1) return { hard, fresh, rider: down(at, car, face, closing, face === "front" ? 0 : 0.9 * along) }
  // Behind a car that stands he still rolls a little, or he could never steer around it.
  const held = { ...at, v: Math.max(slowest, along) }
  if (!fresh) return { hard, fresh, rider: held }
  return { hard, fresh, rider: { ...held, sway: Math.max(r.sway, 0.3 + 0.4 * hard), pushed: r.u < car.u ? -1 : 1 } }
}

/** One tick later. A rider who has kept clear of a car for long enough can bump into it again. */
export function forget({ leaned, ...r }: Rider): Rider {
  return leaned && leaned.since < clear ? { ...r, leaned: { ...leaned, since: leaned.since + 1 } } : r
}

function down(r: Rider, car: Car, face: Face, speed: number, left: number): Rider {
  const fallen = fall(r, "car")
  return { ...fallen, fallen: { ticks: 0, cause: "car", met: { car: car.id, face, speed, left } } }
}

/** Whoever cannot get out of the way by himself is pushed by the cars he touches, along the road or to the side. */
export function shoved(r: Rider, cars: readonly Car[]): Rider {
  let { s, u, v } = r
  const settled = !r.fallen || r.fallen.ticks > seen
  for (let round = 0; round < 6; round++) {
    const car = cars.find(c => inside({ ...r, s, u }, c))
    if (!car) break
    const [ds, du] = [s - car.s, u - car.u]
    // Between two cars there is only one way out.
    if (round < 3 && least.along - Math.abs(ds) < least.across - Math.abs(du)) {
      const sign = ds < 0 ? -1 : 1
      s = car.s + sign * least.along
      const along = car.v * car.direction
      if (settled && (along - v) * sign > 0) v = Math.max(0, along)
    } else u = car.u + (du < 0 ? -1 : 1) * least.across
  }
  return s === r.s && u === r.u ? r : { ...r, s, u, v }
}
