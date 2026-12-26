import { clamp, halfWidth, leanOf, mix, smooth, type Road } from "../road/road.ts"
import type { Cause, Rider } from "./contract.ts"

/** What a skater wants. People and the autopilot ask in the same words. */
export interface Hands {
  /** -1 left to 1 right. */
  readonly steer: number
  /** How deep to fold, 0 to 1. */
  readonly tuck: number
  readonly slide: boolean
  /** The side to slide to. Without one the steering or the next bend decides. */
  readonly side?: -1 | 1
}

/** The hill pulls harder than a real one, or a ride down it would take minutes. */
export const gravity = 9.81 * 2.9
/** Air and rolling resistance per metre, upright and folded. */
const drag = { upright: 0.0101, tucked: 0.008 }
/** The sideways acceleration the wheels can hold, in m/s². In a tuck it fades once a bend asks for a lot. */
export const grips = { upright: 9, tucked: 6.4, faded: 3.2, sliding: 15 }
/** How much of a bend the board follows by itself, how hard steering turns it, and how fast it stops drifting. */
const upright = { follow: 0.8, turn: 9, damp: 1.6 }
const tucked = { follow: 0.68, turn: 6, damp: 1.6 }
const sliding = { follow: 0.94, turn: 9.5, damp: 2.3 }

/** Ticks a slide lasts at least. A short tap gives one of this length. */
export const tapTicks = 24
/** The slowest a board still slides. */
export const slideSpeed = 7
/** The middle of the rider may be this far from the middle of the road. */
export const brink = halfWidth + 0.2
/** Nobody who is still up rolls slower than this. */
export const slowest = 3

/** The grip of a pose in a bend that needs `need` m/s². `help` keeps the wheels of a beginner from letting go. */
export function gripOf(tuck: number, slide: number, need: number, help = 0) {
  const folded = mix(mix(grips.tucked, grips.faded, smooth(5, 9, Math.abs(need))), grips.upright, help)
  return mix(mix(grips.upright, folded, tuck), grips.sliding, slide)
}

/** What each part of the pose gives, blended the way the pose is. */
const blend = (r: Rider, key: keyof typeof upright) =>
  mix(mix(upright[key], tucked[key], r.tuck), sliding[key], r.slide)

/** A slide starts by throwing the board, which pulls towards the lowered hand for a moment. */
function pull(r: Rider) {
  const age = r.held > 0 ? r.held : r.tapped > 0 ? tapTicks - r.tapped : tapTicks
  return 7.5 * r.side * smooth(0, 6, age) * (1 - smooth(14, tapTicks, age))
}

/** The steering that makes the board pull `wish` m/s² to the right of the road's own line. */
export function steerFor(road: Road, r: Rider, wish: number) {
  const need = r.v * r.v * road.curvature(r.s)
  return clamp((need * (1 - blend(r, "follow")) + wish + r.vu * blend(r, "damp") - pull(r)) / blend(r, "turn"), -1, 1)
}

function board(road: Road, r: Rider, hands: Hands): Pick<Rider, "held" | "tapped" | "side"> {
  if (hands.slide && r.v > slideSpeed) {
    if (r.held > 0) return { held: r.held + 1, tapped: 0, side: r.side }
    const bend = road.curvature(r.s + 9)
    const steer = Math.abs(r.steer) > 0.35 ? r.steer : Math.abs(bend) > 0.004 ? bend : r.steer
    const side = hands.side ?? (steer < 0 ? -1 : 1)
    // The other hand can only go down once the board is back in line.
    if (side !== r.side && r.slide > 0.15) return { held: 0, tapped: 0, side: r.side }
    return { held: 1, tapped: 0, side }
  }
  const left = r.held > 0 ? tapTicks - r.held : r.tapped - 1
  return { held: 0, tapped: Math.max(0, left), side: r.side }
}

/** Ease towards a goal with a limited speed, and arrive. */
function toward(value: number, goal: number, rate: number, rise: number, fall: number, dt: number) {
  const next = value + clamp((goal - value) * rate, -fall, rise) * dt
  return Math.abs(goal - next) < 0.004 ? goal : clamp(next, 0, 1)
}

/** Move a rider on by one tick. The player, the rival and every autopilot go through here. */
export function skate(road: Road, r: Rider, hands: Hands, dt: number, help = 0): Rider {
  const { held, tapped, side } = board(road, r, hands)
  const out = held > 0 || tapped > 0
  const slide = toward(r.slide, out ? 1 : 0, 14, 5.5, 4, dt)
  const tuck = toward(r.tuck, out || r.sway > 0.25 ? 0 : clamp(hands.tuck, 0, 1), 5, 3.4, 5, dt)
  const wish = clamp(hands.steer, -1, 1)
  const steer = r.steer + (wish - r.steer) * Math.min(1, (Math.abs(wish) > Math.abs(r.steer) ? 10 : 14) * dt)
  const pose = { ...r, held, tapped, side, slide, tuck, steer }

  const curvature = road.curvature(r.s)
  const need = r.v * r.v * curvature
  const grip = gripOf(tuck, slide, need, help) * (1 - 0.25 * r.sway)
  const asked = need * blend(pose, "follow") + steer * blend(pose, "turn") - r.vu * blend(pose, "damp") + pull(pose)
  const carve = clamp(asked, -grip, grip)

  // The rough edge of the asphalt holds a board that comes back, not one that is carried out.
  const inward = -Math.sign(r.u)
  const back = steer * inward > 0.2 ? 3.5 : 0
  const edge = r.vu * inward > 0.4 ? 0 : inward * smooth(1.6, 3.4, Math.abs(r.u)) * Math.max(7 * slide, back, 7 * help)
  const reach = 0.4 * r.v
  const vu = clamp(r.vu + (carve - need + edge + 2.6 * r.sway * r.pushed) * dt, -reach, reach)

  const air = mix(drag.upright, drag.tucked, tuck) * r.v * r.v
  const scrub = slide * (1.1 + 0.24 * r.v) + 0.1 * Math.max(0, Math.abs(carve) - 5) + 1.2 * r.sway
  const v = Math.max(slowest, r.v + (gravity * road.grade(r.s) - air - scrub) * dt)

  const lean = r.lean + (leanOf(carve, slide) - r.lean) * 4.5 * dt

  // The inside of a bend is shorter.
  const s = r.s + (v * dt) / Math.max(0.6, 1 - curvature * r.u)
  const next = { ...pose, s, u: r.u + vu * dt, v, vu, carve, lean, sway: Math.max(0, r.sway - dt / 1.15) }
  return { ...next, strain: strain(road, next, help) }
}

/** The bend within the next half second asks for this share of the grip. The wheels chatter before they let go. */
function strain(road: Road, r: Rider, help: number) {
  let need = 0
  for (const ahead of [0, 0.25, 0.5]) need = Math.max(need, r.v * r.v * Math.abs(road.curvature(r.s + r.v * ahead)))
  return smooth(0.72, 1.12, need / gripOf(r.tuck, 0, need, help)) * (1 - r.slide)
}

/** After the line the board slows down evenly, so that it stands at `stop`. */
export function coast(road: Road, r: Rider, stop: number, lane: number, dt: number): Rider {
  const room = stop - r.s
  if (room < 0.05 || r.v < 0.05) return { ...r, v: 0, vu: 0, steer: 0, carve: 0, lean: 0, strain: 0, slide: 0, tuck: 0 }
  const steer = steerFor(road, r, clamp(3 * (lane - r.u) - 3 * r.vu, -4, 4))
  const rolled = skate(road, r, { steer, tuck: 0, slide: false }, dt)
  const v = Math.max(0, r.v - ((r.v * r.v) / (2 * room)) * dt)
  return { ...rolled, v, s: r.s + v * dt, u: r.u + rolled.vu * dt, vu: clamp(rolled.vu, -0.3 * v, 0.3 * v) }
}

export const fall = (r: Rider, cause: Cause, how: Omit<NonNullable<Rider["fallen"]>, "ticks" | "cause"> = {}): Rider =>
  ({ ...r, fallen: { ticks: 0, cause, ...how } })

/** What a body loses of its speed while it slides, in m/s². */
const scrape = 11
/** What stops a rider takes his speed away only after this many ticks: a slow screen needs them to see how fast he came. */
export const seen = 3
/** Metres a second along the road. A car that came the other way takes a fallen rider back with it. */
export function drift({ v, fallen }: Rider) {
  if (fallen?.left === undefined || fallen.ticks < seen) return v
  const { left } = fallen
  return fallen.ticks === seen ? left : v * (left < 0 ? -1 : 1)
}
/** Where a fallen rider will lie if nothing else happens to him. */
export function restOf(r: Rider) {
  const along = r.fallen?.left !== undefined && r.fallen.ticks < seen ? r.fallen.left : drift(r)
  return r.s + (along * Math.abs(along)) / (2 * scrape)
}

/** The rules only keep track of where a fallen rider ends up. The picture works out how the body gets there. */
export function tumble(road: Road, r: Rider, dt: number): Rider {
  if (!r.fallen) return r
  const along = drift(r)
  const v = Math.max(0, Math.abs(along) - scrape * dt)
  // A body slides straight on, and a bend turns away from it.
  const vu = (r.vu - along * along * road.curvature(r.s) * dt) * Math.max(0, 1 - 2.2 * dt)
  const fallen = { ...r.fallen, ticks: r.fallen.ticks + 1 }
  return { ...r, v, vu, s: r.s + Math.sign(along) * v * dt, u: r.u + vu * dt, fallen }
}
