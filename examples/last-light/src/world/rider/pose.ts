import { smooth } from "../../road/road.ts"
import { add, cross, dot, scale, sub, unit, type Vec } from "../mesh.ts"
import { axle, boneIndex, bones, deckHeight, lengths, rest, track, wheelRadius, type Bone, type Side } from "./bones.ts"
import { after, align, around, beside, blend, facing, still, turned, twist, undo, type Turn } from "./turn.ts"

// Every pose is written in the frame of the ride: x to the right of travel, y up from the road under the middle of the
// board, and -z ahead.

/** Where a hand is, seen from its shoulder by the chest: metres outward, up and back. */
export interface Reach {
  readonly hand: Vec
  /** Which way the elbow points. */
  readonly elbow: Vec
  /** Turn of the palm about the forearm, and its bend towards the palm. */
  readonly palm?: readonly [turn: number, bend: number]
}
/** Metres towards the nose and to the board's right, the way the toes point from the nose, and how high the heel is. */
export interface Step {
  readonly at: readonly [number, number]
  readonly toes: number
  readonly heel?: number
}
type Angles = readonly [yaw: number, pitch: number, roll: number]

/** One pose as a person would describe it. Angles are in degrees and seen from the road. */
export interface Key {
  readonly hips: Vec
  readonly pelvis: Angles
  readonly chest: Angles
  readonly head: Angles
  readonly left: Reach
  readonly right: Reach
  readonly front: Step
  readonly back: Step
  /** How far each knee falls outward, left and right. */
  readonly knees?: readonly [number, number]
}

export interface Arm {
  readonly upper: Turn
  readonly elbow: number
  readonly hand: Turn
}
/** The same pose in turns of the joints, which can be mixed with others. */
export interface Stance {
  readonly hips: Vec
  readonly pelvis: Turn
  readonly chest: Turn
  readonly head: Turn
  readonly left: Arm
  readonly right: Arm
  /** Six numbers a foot: at, toes, heel, knee. */
  readonly feet: readonly number[]
}

const degree = Math.PI / 180
const angles = ([yaw, pitch, roll]: Angles) => facing(yaw * degree, pitch * degree, roll * degree)
const flip = ([x, y, z]: Vec): Vec => [-x, y, z]
export const sides = ["L", "R"] as const

/** How each limb lies at rest: along the bone, and the way the next bone folds. */
const bent = (from: Bone, to: Bone, way: Vec) => {
  const along = unit(sub(rest[to], rest[from]))
  return { along, fold: beside(way, along) }
}
export const limbRest = Object.fromEntries(
  sides.map(side => [
    side,
    {
      upper: bent(`upper${side}`, `fore${side}`, [0, 0, -1]),
      fore: bent(`fore${side}`, `hand${side}`, [0, 0, -1]),
      thigh: bent(`thigh${side}`, `shin${side}`, [0, 0, 1]),
      shin: bent(`shin${side}`, `foot${side}`, [0, 0, 1])
    }
  ])
) as Record<Side, Record<"upper" | "fore" | "thigh" | "shin", { readonly along: Vec; readonly fold: Vec }>>

/** Put the joint between two bones where both reach: off the straight line, towards `pole`. */
export function reach(root: Vec, goal: Vec, pole: Vec, first: number, second: number) {
  const way = sub(goal, root)
  const distance = Math.min(first + second - 0.002, Math.max(Math.abs(first - second) + 0.02, Math.hypot(...way)))
  const line = unit(way)
  const out = beside(pole, line)
  const along = (distance * distance + first * first - second * second) / (2 * distance)
  const off = Math.sqrt(Math.max(0, first * first - along * along))
  return { joint: add(root, add(scale(line, along), scale(out, off))), end: add(root, scale(line, distance)), out }
}

/** Turn a limb from its rest so that it runs `along` and folds away from `out`. */
export const lay = (at: { readonly along: Vec; readonly fold: Vec }, along: Vec, out: Vec) =>
  align(at.along, at.fold, along, beside(scale(out, -1), along))

function arm(side: Side, { hand, elbow, palm = [0, 0] }: Reach): Arm {
  const outward = side === "L" ? flip : (v: Vec) => v
  const { joint, end, out } = reach([0, 0, 0], outward(hand), outward(elbow), lengths.upper, lengths.fore)
  const at = limbRest[side]
  const [first, second] = [unit(joint), unit(sub(end, joint))]
  const turn = around(at.fore.along, palm[0] * degree * (side === "L" ? -1 : 1))
  const bend = around(cross(at.fore.along, wristFold(side)), palm[1] * degree)
  return { upper: lay(at.upper, first, out), elbow: Math.acos(Math.min(1, dot(first, second))), hand: after(turn, bend) }
}
/** The end of a forearm turns with the hand but does not bend with it. */
export const wristTurn = (side: Side, fore: Turn, hand: Turn): Turn =>
  after(fore, twist(after(undo(fore), hand), limbRest[side].fore.along))

/** The way a palm looks at rest. */
const wristFold = (side: Side): Vec => {
  const v = unit([-0.72, -0.66, -0.2])
  return side === "L" ? flip(v) : v
}

export function stance(key: Key): Stance {
  const foot = ({ at, toes, heel = 0 }: Step, knee: number) => [...at, toes * degree, heel * degree, knee * degree]
  const [left, right] = key.knees ?? [0, 0]
  return {
    hips: key.hips,
    pelvis: angles(key.pelvis),
    chest: angles(key.chest),
    head: angles(key.head),
    left: arm("L", key.left),
    right: arm("R", key.right),
    feet: [...foot(key.front, left), ...foot(key.back, right)]
  }
}

const mixVec = (a: Vec, b: Vec, t: number): Vec => add(scale(a, 1 - t), scale(b, t))
export const mixArm = (a: Arm, b: Arm, t: number): Arm => ({
  upper: blend(a.upper, b.upper, t),
  elbow: a.elbow * (1 - t) + b.elbow * t,
  hand: blend(a.hand, b.hand, t)
})
/** `arms` is the share of the second stance that the arms take, when they are ahead of the body or behind it. */
export function mixStance(a: Stance, b: Stance, t: number, arms = t): Stance {
  if (t <= 0) return a
  return {
    hips: mixVec(a.hips, b.hips, t),
    pelvis: blend(a.pelvis, b.pelvis, t),
    chest: blend(a.chest, b.chest, t),
    head: blend(a.head, b.head, t),
    left: mixArm(a.left, b.left, arms),
    right: mixArm(a.right, b.right, arms),
    feet: a.feet.map((n, i) => n * (1 - t) + b.feet[i]! * t)
  }
}

/** Where every bone is: how far it has turned since the rest pose, and where its joint went. */
export interface Skeleton {
  readonly turns: Turn[]
  readonly places: Vec[]
}

/** What the ride adds to a stance. */
export interface Ride {
  /** Turn of the board from the way it travels, its tilt about its length, and the metres its wheels rolled. */
  readonly board: { readonly yaw: number; readonly tilt: number; readonly rolled: number }
  /** Turn of the feet about the road, share by share up the body, in radians to the right. */
  readonly lean: number
  readonly top: number
  readonly hips: Vec
  readonly pelvis: Angles
  readonly chest: Angles
  readonly head: Angles
  /** Added to the arms, in radians: up from the side, back, and more bend of the elbow. */
  readonly arms: { readonly L: Swing; readonly R: Swing }
  /** Metres from the hand to where it touches the road, or null, and how much the hand is held there. */
  readonly plant: { readonly side: Side; readonly at: Vec; readonly way: Vec; readonly hold: number } | null
  /** How much the hands are held on the small of the back. */
  readonly rest: number
}
export type Swing = readonly [up: number, back: number, bend: number]

const pivot: Vec = [0, 0.1, 0]
/** From the road up to the wrist, with the puck in between. */
const palmHeight = 0.074
const about = (p: Vec, q: Turn, center: Vec): Vec => add(center, turned(q, sub(p, center)))

/** Work out every bone, from the board up to the hips and from there to hands and feet. */
export function pose(s: Stance, ride: Ride): Skeleton {
  const turns: Turn[] = bones.map(() => still)
  const places: Vec[] = bones.map(name => rest[name])
  const set = (name: Bone, q: Turn, p: Vec) => {
    turns[boneIndex[name]] = q
    places[boneIndex[name]] = p
  }
  /** Where a point of the resting body is, carried by a bone that is already placed. */
  const carried = (name: Bone, p: Vec): Vec =>
    add(places[boneIndex[name]]!, turned(turns[boneIndex[name]]!, sub(p, rest[name])))

  // ---- the board: the deck tilts on its trucks, and the trucks answer by steering
  const { yaw, tilt, rolled } = ride.board
  const course = facing(yaw, 0, 0)
  const deck = after(course, facing(0, 0, tilt))
  const deckAt = (p: Vec) => add(pivot, turned(deck, sub(p, pivot)))
  set("deck", deck, deckAt([0, 0, 0]))
  for (const [name, end] of [["nose", -1], ["tail", 1]] as const) {
    const steer = after(course, facing(-end * tilt * 0.55, 0, 0))
    const center = turned(course, [0, wheelRadius, axle * end])
    set(name, steer, sub(center, turned(steer, [0, wheelRadius, axle * end])))
    for (const side of [-1, 1]) {
      const wheel = `wheel${(end < 0 ? 0 : 2) + (side < 0 ? 0 : 1)}` as Bone
      const spin = after(steer, around([1, 0, 0], -rolled / wheelRadius))
      const hub: Vec = [track * side, 0, 0]
      set(wheel, spin, sub(add(center, turned(steer, hub)), turned(spin, [track * side, wheelRadius, axle * end])))
    }
  }

  // ---- the trunk leans about the road, more the higher it is
  const lean = facing(0, 0, ride.lean)
  const pelvis = after(facing(0, 0, ride.lean * 0.9), after(s.pelvis, angles(ride.pelvis)))
  const chest = after(facing(0, 0, ride.lean + ride.top), after(s.chest, angles(ride.chest)))
  const head = after(facing(0, 0, ride.lean * 0.45 + ride.top * 0.3), after(s.head, angles(ride.head)))
  let hips = about(add(s.hips, ride.hips), lean, [0, 0.1, 0])

  // ---- the feet stay on the deck, so the hips come down as far as the legs need
  const ankles = {} as Record<Side, Vec>
  const soles = {} as Record<Side, Turn>
  const toward = {} as Record<Side, Vec>
  sides.forEach((side, i) => {
    const [ahead, across, toes, heel, knee] = s.feet.slice(i * 5, i * 5 + 5) as [number, number, number, number, number]
    const flat = facing(toes, 0, 0)
    const ball: Vec = [rest[`toes${side}`][0], 0, rest[`toes${side}`][2]]
    const raised = after(flat, around([1, 0, 0], -heel))
    // The heel comes up around the ball of the foot, which keeps its place on the grip.
    const middle: Vec = [rest[`foot${side}`][0], 0, -0.045]
    const base: Vec = [across, deckHeight + 0.004, -ahead]
    const ballAt = add(base, turned(flat, sub(ball, middle)))
    const foot = add(ballAt, turned(raised, sub(rest[`foot${side}`], ball)))
    ankles[side] = deckAt(foot)
    soles[side] = after(deck, raised)
    set(`foot${side}`, soles[side], ankles[side])
    set(`toes${side}`, after(deck, flat), deckAt(add(ballAt, [0, rest[`toes${side}`][1], 0])))
    const out = side === "L" ? -1 : 1
    const [sole, belly] = [turned(after(deck, flat), [0, 0, -1]), turned(pelvis, [0, -0.25, -1])]
    toward[side] = turned(facing(knee * out, 0, 0), add(scale(sole, 0.55), scale(belly, 0.45)))
  })
  const longest = (lengths.thigh + lengths.shin) * 0.985
  const spine = [["waist", 0.3, "pelvis"], ["ribs", 0.68, "waist"], ["chest", 1, "ribs"]] as const
  const { plant } = ride
  const palm = plant && add(plant.at, [0, palmHeight, 0])
  let pulled = 0
  for (let round = 0; round < 4; round++) {
    for (const side of sides) {
      const hip = add(hips, turned(pelvis, sub(rest[`thigh${side}`], rest.pelvis)))
      const leg = sub(ankles[side], hip)
      const over = Math.hypot(...leg) - longest
      if (over > 0) hips = add(hips, scale(unit(leg), over))
    }
    set("pelvis", pelvis, hips)
    for (const [name, share, under] of spine) set(name, blend(pelvis, chest, share), carried(under, rest[name]))
    if (!plant || !palm || round === 3) continue
    // A hand on the road pulls the body down to it, but not a body that is already on its way up.
    const arm = sub(palm, carried("chest", rest[`upper${plant.side}`]))
    const over = Math.hypot(...arm) - (lengths.upper + lengths.fore) * 0.96
    const pull = Math.min(over, 0.13 * plant.hold - pulled)
    if (pull <= 0) continue
    hips = add(hips, scale(unit(arm), pull))
    pulled += pull
  }
  set("neck", blend(chest, head, 0.42), carried("chest", rest.neck))
  set("head", head, carried("neck", rest.head))

  // ---- legs. When the hips sit close to the deck, the knees have nowhere to go but up.
  const lift: Vec = [0, 0.6 * smooth(0.52, 0.4, hips[1]), 0]
  for (const side of sides) {
    const hip = carried("pelvis", rest[`thigh${side}`])
    const { joint, out } = reach(hip, ankles[side], add(toward[side], lift), lengths.thigh, lengths.shin)
    const at = limbRest[side]
    const thigh = lay(at.thigh, unit(sub(joint, hip)), out)
    const shin = lay(at.shin, unit(sub(ankles[side], joint)), out)
    set(`thigh${side}`, thigh, hip)
    set(`hip${side}`, blend(pelvis, thigh, 0.5), hip)
    set(`shin${side}`, shin, joint)
    set(`knee${side}`, blend(thigh, shin, 0.5), joint)
  }

  // ---- arms
  for (const side of sides) {
    const own = side === "L" ? s.left : s.right
    const [up, back, bend] = ride.arms[side]
    const sign = side === "L" ? -1 : 1
    const at = limbRest[side]
    const swung = after(around([0, 0, 1], up * sign), after(around([1, 0, 0], back), own.upper))
    let upper = after(chest, swung)
    // A raised arm takes the shoulder up with it.
    const along = turned(swung, at.upper.along)
    const raise = Math.max(-0.12, along[1] * 0.42 + 0.1)
    const collar = after(chest, after(around([0, 0, 1], raise * sign), around([0, 1, 0], -along[2] * 0.22 * sign)))
    set(`collar${side}`, collar, carried("chest", rest[`collar${side}`]))
    const shoulder = carried(`collar${side}`, rest[`shoulder${side}`])
    const hinge = unit(cross(at.upper.along, at.upper.fold))
    let fore = after(upper, around(hinge, Math.min(2.5, Math.max(0.06, own.elbow + bend))))
    let elbow = add(shoulder, turned(upper, sub(rest[`fore${side}`], rest[`upper${side}`])))
    let wrist = add(elbow, turned(fore, sub(rest[`hand${side}`], rest[`fore${side}`])))
    let hand = after(fore, own.hand)

    const hold = (goal: Vec, share: number, palm?: Turn) => {
      const pole = sub(elbow, scale(add(shoulder, wrist), 0.5))
      const out = Math.hypot(...pole) < 0.01 ? turned(chest, [0, 0, 1]) : pole
      const bent = reach(shoulder, mixVec(wrist, goal, share), out, lengths.upper, lengths.fore)
      const loose = hand
      elbow = bent.joint
      wrist = bent.end
      upper = lay(at.upper, unit(sub(elbow, shoulder)), bent.out)
      const foreTurn = lay(at.fore, unit(sub(wrist, elbow)), bent.out)
      hand = palm ? blend(loose, palm, share) : after(foreTurn, after(undo(fore), loose))
      fore = foreTurn
    }
    if (ride.rest > 0.01) {
      const small = carried("pelvis", [0.05 * sign, 1.02, 0.165])
      hold(small, ride.rest)
    }
    if (plant && palm && plant.side === side && plant.hold > 0.001) {
      const { way, hold: share } = plant
      const fingers = beside(add(way, scale(sub(palm, shoulder), 0.6)), [0, 1, 0])
      const flat = align(at.fore.along, beside(wristFold(side), at.fore.along), fingers, [0, -1, 0])
      hold(palm, share, flat)
    }
    set(`upper${side}`, upper, shoulder)
    set(`shoulder${side}`, blend(collar, upper, 0.5), shoulder)
    set(`fore${side}`, fore, elbow)
    set(`elbow${side}`, blend(upper, fore, 0.5), elbow)
    set(`wrist${side}`, wristTurn(side, fore, hand), wrist)
    set(`hand${side}`, hand, wrist)
    set(`fingers${side}`, hand, carried(`hand${side}`, rest[`fingers${side}`]))
  }
  return { turns, places }
}
