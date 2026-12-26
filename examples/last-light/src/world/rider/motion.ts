import { clamp, crown, halfWidth, leanOf, place, smooth, steepest, type Road } from "../../road/road.ts"
import { pull, spring, type Spring } from "../math.ts"
import { add, scale, type Vec } from "../mesh.ts"
import { noise } from "../noise.ts"
import type { CarState, RiderState } from "../scene.ts"
import type { Side } from "./bones.ts"
import { crowded, mixArm, mixStance, pose, type Arm, type Ride, type Skeleton, type Stance } from "./pose.ts"
import * as poses from "./poses.ts"
import { after, facing, turned, type Turn } from "./turn.ts"
import { past, wallsOf } from "./walls.ts"

/** How one person rides. Two people on the same line never move alike. */
export interface Style {
  readonly seed: number
  /** Multipliers: how far the body leans, how low it sits, how much the arms and the trunk give. */
  readonly lean: number
  readonly sink: number
  readonly loose: number
  /** Whether the arms trail beside the hips in a tuck. Otherwise the hands rest on the small of the back. */
  readonly trails?: boolean
  /** Radians by which the arms are held further from the body, and degrees by which the chest is more side-on. */
  readonly open?: number
  readonly shy?: number
  /** What the arms do behind the line. */
  readonly glad?: keyof typeof poses.glad
}

export const styles = {
  player: { seed: 3, lean: 1, sink: 1, loose: 1 },
  rival: { seed: 11, lean: 0.93, sink: 1.2, loose: 1.15, trails: true, open: 0.14, shy: 9, glad: "hand" }
} as const satisfies Record<string, Style>

/** Every spring: how often it swings in a second and how soon it settles. The hips lead, shoulders and arms follow. */
const springs = {
  bank: [1.9, 0.9],
  hips: [1.8, 0.78],
  top: [1.35, 0.62],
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
  behind: [2, 1],
  wide: [1.8, 0.7],
  sway: [2.4, 1],
  tall: [0.7, 0.9],
  glad: [1.1, 0.75],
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
  /** The hand that goes down to the road. It has to be up again before the other one takes its turn. */
  let lowered: Side = "L"
  const aside: Record<Side, Vec> = { L: [0, 0, 0], R: [0, 0, 0] }
  /** Radians to the right by which a car beside him holds him up. */
  let propped = 0

  /** Smooth wandering between -1 and 1, different for every channel. */
  const wander = (channel: number, rate: number) => {
    return clamp(noise(clock * rate + style.seed * 31, channel * 17.7) * 1.5, -1, 1)
  }

  function step(
    rider: RiderState, dt: number, cut: boolean, cars: readonly CarState[] = [], other: RiderState | null = null
  ): Moment {
    const { v, tuck, slide, side, strain, finished } = rider
    const frame = frameOf(road, rider)
    const walls = wallsOf(road, frame.at, frame.turn, rider, cars, other)
    /** Metres from the middle of the board to whatever is nearest on either side. */
    const room = (sign: number) =>
      Math.min(3, ...walls.filter(({ out }) => out[0] * sign < 0).map(wall => -past(wall, [0, 0.1, 0], 0)))
    const [left, right] = [Math.max(0, room(-1)), Math.max(0, room(1))]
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

    const done = finished === null ? 0 : smooth(0.1, 1.4, finished)
    // Nobody can lean further towards a car than until he leans on it.
    const wished = leanOf(rider.carve, slide) * style.lean
    const push = clamp(wished, -Math.max(0, left - 0.15) / 1.3, Math.max(0, right - 0.15) / 1.3)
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
    const wind = to("wind", side * rising * (1 - slide))
    const wide = to("wide", Math.max(smooth(0.45, 1, strain) * (1 - slide), rider.sway * 0.8))
    const sway = to("sway", rider.sway)
    const tall = to("tall", done)
    const glad = to("glad", finished !== null && finished > 0.35 && finished < 2.3 ? 1 : 0)

    const turning = smooth(0.1, 0.42, Math.abs(hips))
    let s: Stance = mixStance(poses.cruise, hips < 0 ? poses.heelside : poses.toeside, turning)
    s = mixStance(s, poses.wobble, clamp(wide, 0, 1) * 0.9)
    const calm = 1 - 0.35 * clamp(wide, 0, 1)
    s = mixStance(s, poses.tuck, clamp(folded, 0, 1) * (1 - 0.12 * turning) * calm, 0)
    s = mixStance(s, wind < 0 ? poses.windHeel : poses.windToe, Math.min(1, Math.abs(wind)) * 0.8)
    s = mixStance(s, poses.heelSlide, clamp(heel, 0, 1.04))
    s = mixStance(s, poses.toeSlide, clamp(toe, 0, 1.04))
    s = mixStance(s, poses.ease, clamp(tall, 0, 1))
    if (glad > 0) {
      const { left, right } = poses.glad[style.glad ?? "arms"]
      s = { ...s, left: mixArm(s.left, left, Math.min(1, glad)), right: mixArm(s.right, right, Math.min(1, glad)) }
    }

    const tight = (free: number) => 1 - smooth(0.4, 0.85, free)
    const { narrow } = poses
    s = { ...s, left: mixArm(s.left, narrow.left, tight(left)), right: mixArm(s.right, narrow.right, tight(right)) }

    if (cut) arms = [[s.left, s.right], [s.left, s.right]]
    const share = 1 - Math.exp(-15 * dt)
    let goal: readonly [left: Arm, right: Arm] = [s.left, s.right]
    arms = arms.map(([left, right]) => (goal = [mixArm(left, goal[0], share), mixArm(right, goal[1], share)]))
    // On their way behind the back the arms swing out and round the hips. The body follows them down.
    const away = 1 - smooth(0.02, 0.4, Math.max(slide, sliding))
    const behind = clamp(to("behind", smooth(0.08, 0.62, folded) * calm * away), 0, 1)
    const goals = style.trails ? poses.trailing : poses.tuck
    if (behind > 0.001) {
      const round = (from: Arm, by: Arm, end: Arm) =>
        behind > 0.999 ? end : mixArm(mixArm(from, by, behind), mixArm(by, end, behind), behind)
      goal = [round(goal[0], poses.swept.left, goals.left), round(goal[1], poses.swept.right, goals.right)]
    }
    s = { ...s, left: goal[0], right: goal[1] }

    // Look through the bend, sooner than the body goes there.
    const here = road.at(rider.s)
    const ahead = road.at(rider.s + clamp(v * 1.1, 10, 30))
    const bend = Math.atan2(Math.sin(ahead.heading - here.heading), Math.cos(ahead.heading - here.heading))
    const gaze = to("gaze", clamp(bend * 0.8, -0.75, 0.75) * (1 - done))
    const nod = to("nod", surge * 0.25)
    const yaw = to("yaw", clamp(-rider.vu * 0.02, -0.1, 0.1) + rider.steer * 0.06)

    // Nobody stands still on a rolling board.
    const free = (1 - 0.6 * folded) * style.loose
    const breath = Math.sin(clock * (1.7 + 0.8 * quick)) * (0.5 + 0.5 * quick + tall)
    const against = quick * 6 * (1 - folded) * (1 - sliding)
    const chestPitch = nod * 6 + breath * 0.7 + wander(1, 0.7) * 1.6 * free + surge * 7 + against
    const lateral = clamp(rider.carve / 9.81, -1, 1)
    const late = top - hips
    const arm = (sign: 1 | -1, up: Name, back: Name) =>
      [
        to(up, 0) + (wander(sign + 4, 0.55) * 0.09 + Math.abs(late) * 0.9 - sign * late * 0.7) * free + wide * 0.12 +
          breath * 0.012 + (style.open ?? 0) * (1 - folded) * (1 - sliding),
        to(back, quick * 0.16 * (1 - folded) - surge * 0.3) + wander(sign + 8, 0.6) * 0.1 * free,
        wander(sign + 12, 0.5) * 0.12 * free + shake * 2
      ] as const

    const lean = hips * (1 - 0.12 * folded)
    const sunk = (0.03 + 0.03 * quick) * style.sink * (1 - folded) * (1 - tall) * (1 - sliding)
    const rideNow: Ride = {
      board: { yaw: side * slide * acrossRoad + shake * 0.6 + rider.steer * 0.03, tilt, rolled },
      lean,
      top: late * 0.9 + shake * 0.5,
      hips: [
        (hips - bank) * 0.25 + wander(2, 0.6) * 0.012 * free + sway * 0.08 * Math.sin(clock * 9),
        bump * 0.7 - sunk + breath * 0.002 + wander(3, 0.8) * 0.008 * free,
        surge * 0.05
      ],
      pelvis: [yaw * 25 + wander(5, 0.5) * 2 * free, nod * 2, 0],
      chest: [
        yaw * 45 + wander(6, 0.45) * 2.5 * free + (gaze * 14 + (style.shy ?? 0) * (1 - folded)) * (1 - sliding),
        chestPitch - glad * 7,
        wander(7, 0.6) * 1.2 * free
      ],
      head: [
        gaze / degree + wander(9, 0.35) * 3.5 * free + tall * Math.sin(clock * 0.9) * 48,
        nod * 4 + bump * 3 + wander(10, 0.5) * 1.5,
        -lateral * 3
      ],
      arms: { L: arm(-1, "armUpL", "armBackL"), R: arm(1, "armUpR", "armBackR") },
      plant: null,
      rest: style.trails ? 0 : smooth(0.3, 1, behind)
    }

    // The lowered hand glides over the road just beside the shoulder, and trails a little.
    const near = side < 0 ? "L" : "R"
    if (cut || all.touch.value < 0.02) lowered = near
    const down = to("touch", lowered === near && slide > 0.3 ? smooth(0.45, 0.85, sliding) : 0)
    const [x, z] = lowered === "L" ? [-0.68, 0.08] : [0.52, 0.32]
    const plant: Ride["plant"] = {
      side: lowered,
      at: [x + wander(14, 0.9) * 0.03, wander(15, 2.1) * 0.004, z + wander(16, 0.8) * 0.04],
      way: lowered === "L" ? [-0.8, 0, -0.6] : [0.35, 0, 0.95],
      hold: clamp(down, 0, 1)
    }
    const fade = cut ? 0 : Math.exp(-8 * dt)
    const [asideL, asideR] = [scale(aside.L, fade), scale(aside.R, fade)]
    propped *= cut ? 0 : Math.exp(-7 * dt)
    const most = cut ? steepest : 6 * dt
    const [low, high] = [Math.max(-steepest, propped - most), Math.min(steepest, propped + most)]
    for (let round = 0; ; round++) {
      Object.assign(aside, { L: asideL, R: asideR })
      const lifted: Ride = { ...rideNow, lean: lean + propped, plant, aside, shove: cut ? 1 : 1.5 * dt, walls }
      const skeleton = pose(s, lifted)
      const more = round < 2 ? clamp(propped + crowded(skeleton, walls), low, high) - propped : 0
      if (Math.abs(more) < 0.003) return { skeleton, frame }
      propped += more
    }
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
