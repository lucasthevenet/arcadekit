import { clamp, crown, halfWidth, place, smooth, type Road } from "../../road/road.ts"
import { pull, spring, type Spring } from "../math.ts"
import { add, type Vec } from "../mesh.ts"
import { noise } from "../noise.ts"
import type { RiderState } from "../scene.ts"
import { mixArm, mixStance, pose, type Arm, type Ride, type Skeleton, type Stance } from "./pose.ts"
import * as poses from "./poses.ts"
import { after, facing, turned, type Turn } from "./turn.ts"

/** How one person rides. Two people on the same line never move alike. */
export interface Style {
  readonly seed: number
  /** Multipliers: how far the body leans, how low it sits, how much the arms and the trunk give. */
  readonly lean: number
  readonly sink: number
  readonly loose: number
}

/** Every spring: how often it swings in a second and how soon it settles. The hips lead, shoulders and arms follow. */
const springs = {
  bank: [1.9, 0.9],
  hips: [2.2, 0.72],
  top: [1.5, 0.58],
  tilt: [3.4, 0.6],
  height: [1.7, 0.4],
  nod: [1.2, 0.46],
  yaw: [1.5, 0.48],
  surge: [1.3, 0.55],
  gaze: [1.6, 0.85],
  tuck: [2.3, 0.86],
  heel: [2.2, 0.78],
  toe: [2.2, 0.78],
  wind: [2.4, 0.9],
  touch: [3.4, 1],
  wide: [1.8, 0.7],
  tall: [0.7, 0.9],
  armUpL: [1.45, 0.5],
  armUpR: [1.6, 0.5],
  armBackL: [1.15, 0.45],
  armBackR: [1.25, 0.45],
  bump: [2.6, 0.32]
} as const satisfies Record<string, readonly [number, number]>
type Name = keyof typeof springs

const degree = Math.PI / 180

/** How far across the road the board turns in a full slide, in radians. */
const acrossRoad = 76 * degree

/** Where the ride's own frame stands in the world. */
export interface Frame {
  readonly at: Vec
  readonly turn: Turn
}
function frameOf(road: Road, rider: RiderState): Frame {
  const here = road.at(rider.s)
  const camber = (-2 * 0.035 * rider.u) / halfWidth ** 2
  const drift = Math.atan2(rider.vu, Math.max(3, rider.v))
  return {
    at: place(road, rider.s, rider.u, crown(rider.u)),
    turn: facing(here.heading + drift, Math.atan(here.grade), -Math.atan(camber))
  }
}
export const outward = (frame: Frame, p: Vec): Vec => add(frame.at, turned(frame.turn, p))

export interface Moment {
  /** Bones in the frame of the ride, and that frame. */
  readonly skeleton: Skeleton
  readonly frame: Frame
}

export function mover(road: Road, style: Style) {
  const all = Object.fromEntries(Object.keys(springs).map(name => [name, spring()])) as Record<Name, Spring>
  let clock = style.seed * 7.3
  let rolled = 0
  let knock = 0
  let speed = 0
  /** The arms on their way to where the stance wants them, twice, so that they start and stop softly. */
  let arms: readonly (readonly [left: Arm, right: Arm])[] = []
  let hand: { side: "L" | "R"; at: Vec } = { side: "L", at: [0, 0, 0] }

  /** Smooth wandering between -1 and 1, different for every channel. */
  const wander = (channel: number, rate: number) => {
    return clamp(noise(clock * rate + style.seed * 31, channel * 17.7) * 1.5, -1, 1)
  }

  function step(rider: RiderState, dt: number, cut: boolean): Moment {
    const { v, tuck, slide, side, strain, sway, finished } = rider
    if (cut) {
      rolled = 0
      speed = v
      knock = Math.floor(rider.s / 4.3)
    }
    clock += dt
    rolled += v * dt * (1 - slide)
    const to = (name: Name, goal: number) => {
      const own = all[name]
      if (cut) {
        own.value = goal
        own.speed = 0
        return goal
      }
      return dt > 0 ? pull(own, goal, springs[name][0], springs[name][1], dt) : own.value
    }

    const done = finished === null ? 0 : smooth(0.2, 1.8, finished)
    const push = clamp(Math.atan(rider.carve / 9.81), -0.62, 0.62) * (1 - 0.8 * slide) * style.lean
    const bank = to("bank", push)
    const hips = to("hips", push)
    const top = to("top", push)
    const quick = smooth(8, 26, v)
    const shake = Math.sin(clock * 35) * strain * strain * 0.05 * quick
    const tilt = to("tilt", bank * 0.42 - side * slide * 0.12) + shake

    // Cracks and patches in the road knock at the board. The knees swallow most of it.
    const mark = Math.floor(rider.s / 4.3)
    if (!cut && mark !== knock) {
      const hard = Math.abs(noise(mark * 3.7, style.seed)) ** 2 * quick
      all.bump.speed -= hard * 0.9
      all.nod.speed += hard * 1.6
      all.armUpL.speed += hard * 1.2
      all.armUpR.speed += hard * 1.4
    }
    knock = mark
    const bump = to("bump", 0)
    const surge = to("surge", cut || dt === 0 ? 0 : clamp((v - speed) / dt / 9, -0.6, 0.6))
    speed = v

    const folded = to("tuck", tuck * (1 - done))
    const heel = to("heel", side < 0 ? slide : 0)
    const toe = to("toe", side > 0 ? slide : 0)
    const sliding = Math.max(heel, toe)
    // The shoulders turn against a slide just before the board comes round.
    const rising = clamp(slide - sliding, 0, 1) * 2.2
    const wind = to("wind", rising * (1 - slide))
    const wide = to("wide", Math.max(smooth(0.45, 1, strain) * (1 - slide), sway * 0.8))
    const tall = to("tall", done)

    const turning = smooth(0.1, 0.42, Math.abs(hips))
    let s: Stance = mixStance(poses.cruise, hips < 0 ? poses.heelside : poses.toeside, turning)
    s = mixStance(s, poses.wobble, clamp(wide, 0, 1) * 0.9)
    const fold = clamp(folded, 0, 1) * (1 - 0.3 * turning) * (1 - 0.35 * wide)
    s = mixStance(s, poses.tuck, fold, smooth(0.4, 0.95, fold))
    s = mixStance(s, poses.windUp, clamp(wind, 0, 1) * 0.8)
    s = mixStance(s, poses.heelSlide, clamp(heel, 0, 1.04))
    s = mixStance(s, poses.toeSlide, clamp(toe, 0, 1.04))
    s = mixStance(s, poses.ease, clamp(tall, 0, 1))

    if (cut) arms = [[s.left, s.right], [s.left, s.right]]
    const share = 1 - Math.exp(-15 * dt)
    let goal: readonly [left: Arm, right: Arm] = [s.left, s.right]
    arms = arms.map(([left, right]) => (goal = [mixArm(left, goal[0], share), mixArm(right, goal[1], share)]))
    const [left, right] = goal
    s = { ...s, left, right }

    // Look through the bend, sooner than the body goes there.
    const here = road.at(rider.s)
    const ahead = road.at(rider.s + clamp(v * 1.1, 10, 30))
    const bend = Math.atan2(Math.sin(ahead.heading - here.heading), Math.cos(ahead.heading - here.heading))
    const gaze = to("gaze", clamp(bend * 0.8, -0.75, 0.75) * (1 - done))
    const nod = to("nod", surge * 0.25)
    const yaw = to("yaw", clamp(-rider.vu * 0.02, -0.1, 0.1) + rider.steer * 0.06)

    // Nobody stands still on a rolling board.
    const free = (1 - 0.6 * folded) * style.loose
    const breath = Math.sin(clock * (1.7 + 0.8 * quick)) * (0.5 + 0.5 * quick)
    const against = quick * 6 * (1 - folded) * (1 - sliding)
    const chestPitch = nod * 6 + breath * 0.7 + wander(1, 0.7) * 1.6 * free + surge * 7 + against
    const lateral = clamp(rider.carve / 9.81, -1, 1)
    const late = top - hips
    const arm = (sign: 1 | -1, up: Name, back: Name) =>
      [
        to(up, 0) + (wander(sign + 4, 0.55) * 0.09 + Math.abs(late) * 0.9 - sign * late * 0.7) * free + wide * 0.12,
        to(back, quick * 0.16 * (1 - folded) - surge * 0.3) + wander(sign + 8, 0.6) * 0.1 * free,
        wander(sign + 12, 0.5) * 0.12 * free + shake * 2
      ] as const

    const lean = hips * (1 - 0.25 * folded)
    const sunk = (0.03 + 0.03 * quick) * style.sink * (1 - folded) * (1 - tall) + Math.abs(hips) * 0.05
    const upright = (1 - turning * 0.5) * (1 - clamp(sliding * 2, 0, 1)) * (1 - clamp(wide, 0, 1))
    const rideNow: Ride = {
      board: { yaw: side * slide * acrossRoad + shake * 0.6 + rider.steer * 0.03, tilt, rolled },
      lean,
      top: late * 0.9 + shake * 0.5,
      hips: [
        (hips - bank) * 0.25 + wander(2, 0.6) * 0.012 * free + sway * 0.08 * Math.sin(clock * 9),
        bump * 0.05 - sunk + breath * 0.002 + wander(3, 0.8) * 0.008 * free,
        surge * 0.05
      ],
      pelvis: [yaw * 25 + wander(5, 0.5) * 2 * free, nod * 2, 0],
      chest: [
        yaw * 45 + gaze * 14 * (1 - sliding) + wander(6, 0.45) * 2.5 * free,
        chestPitch,
        wander(7, 0.6) * 1.2 * free
      ],
      head: [
        gaze / degree + wander(9, 0.35) * 3.5 * free + tall * Math.sin(clock * 0.9) * 48,
        nod * 4 + bump * 3 + wander(10, 0.5) * 1.5,
        -lateral * 3
      ],
      arms: { L: arm(-1, "armUpL", "armBackL"), R: arm(1, "armUpR", "armBackR") },
      plant: null,
      rest: clamp(folded * 1.25 - 0.25, 0, 1) * upright
    }

    // The lowered hand glides over the road just beside the shoulder, and trails a little.
    const down = to("touch", smooth(0.45, 0.85, Math.max(heel, toe)) * (slide > 0.3 ? 1 : 0))
    if (slide > 0.05) hand = { side: side < 0 ? "L" : "R", at: side < 0 ? [-0.68, 0, 0.08] : [0.52, 0, 0.32] }
    const at: Vec = [hand.at[0] + wander(14, 0.9) * 0.03, wander(15, 2.1) * 0.004, hand.at[2] + wander(16, 0.8) * 0.04]
    const way: Vec = hand.side === "L" ? [-0.8, 0, -0.6] : [0.35, 0, 0.95]
    const plant = { side: hand.side, at, way, hold: clamp(down, 0, 1) }
    return { skeleton: pose(s, { ...rideNow, plant }), frame: frameOf(road, rider) }
  }
  return { step }
}
export type Mover = ReturnType<typeof mover>

/** The bones in the world. */
export function stand({ skeleton, frame }: Moment): Skeleton {
  return {
    turns: skeleton.turns.map(q => after(frame.turn, q)),
    places: skeleton.places.map(p => outward(frame, p))
  }
}
