import {
  add, clamp, compose, cross, dot, euler, identity, length, limb, mix, normalize, place, scale, smooth, sub, turn,
  type Frame, type V3
} from "./math.ts"
import { partIndex, parts } from "./parts.ts"

/** Bone lengths in metres. Each fighter has a set. */
export interface Build {
  /** Half the distance between the hip joints. */
  readonly hip: number
  readonly thigh: number
  readonly shin: number
  /** Height of the ankle joint above the sole. */
  readonly ankle: number
  readonly pelvisToBelly: number
  readonly bellyToChest: number
  readonly chestToNeck: number
  readonly neckToHead: number
  /** From the chest joint to the left shoulder joint. x is out, y is up, z is forward. */
  readonly shoulder: V3
  readonly upperArm: number
  readonly forearm: number
}

/**
 * A pose in fighter space: +x is towards the opponent, +y is up from the ground, +z is towards the camera.
 * Turning around mirrors x, so every pose is authored once, facing right. The left side is the far, leading side.
 *
 * Turns are `[pitch, yaw, roll]` in radians. Positive pitch bends forward, or points the toes down. Positive yaw turns
 * away from the camera, negative yaw shows it the chest. Positive roll leans to the right, towards the camera.
 */
export interface Pose {
  /** Turns the finished body: `[tumble, spin, 0]`. Tumble falls over backwards, spin turns away from the camera. */
  readonly whirl: V3
  /** The point `whirl` turns around. */
  readonly pivot: V3
  readonly hips: V3
  readonly hipTurn: V3
  /** Relative to the pelvis, shared between the belly and the chest. */
  readonly spine: V3
  /** Relative to fighter space, so the eyes stay on the opponent while the body turns. */
  readonly head: V3
  /** Where the wrist goes. A point out of reach straightens the arm towards it. */
  readonly handL: V3
  readonly handR: V3
  /** Which way the elbow points. The thumb is on the other side. */
  readonly elbowL: V3
  readonly elbowR: V3
  /** `[tilt towards the thumb, twist about the forearm, bend back]`, the same for both hands. */
  readonly wristL: V3
  readonly wristR: V3
  /** Where the sole goes, under the ankle. A height of 0 stands on the ground. */
  readonly footL: V3
  readonly footR: V3
  readonly kneeL: V3
  readonly kneeR: V3
  /** Relative to fighter space. */
  readonly soleL: V3
  readonly soleR: V3
  /** Show an open palm instead of a fist. */
  readonly openL: boolean
  readonly openR: boolean
}
export const channels = [
  "whirl", "pivot", "hips", "hipTurn", "spine", "head", "handL", "handR", "elbowL", "elbowR", "wristL", "wristR",
  "footL", "footR", "kneeL", "kneeR", "soleL", "soleR"
] as const
export type Channel = (typeof channels)[number]

/** Fighters stand a little below the surface of the lake, so the water closes around their feet. */
export const ground = -0.035
/** The lake bed. Nothing goes below it. */
export const bed = -0.06

/** Fighter space seen from the body: forward is +z, the left side is +x. */
const facingForward: Frame = { x: [0, 0, -1], y: [0, 1, 0], z: [1, 0, 0], at: [0, 0, 0] }
const turned = (t: V3, at: V3 = [0, 0, 0]) => euler(t[0], t[1], t[2], at)

/** The joint between two bones that reach from `from` towards `to`, bent towards `pole`. */
function bend(from: V3, to: V3, a: number, b: number, pole: V3): { readonly joint: V3; readonly end: V3 } {
  const line = sub(to, from)
  const full = a + b - 1e-3
  // Coming to full stretch gently keeps the elbow or knee from snapping straight.
  const soft = full * 0.94
  const away = length(line)
  const eased = away < soft ? away : full - (full - soft) * Math.exp((soft - away) / (full - soft))
  const far = clamp(eased, Math.abs(a - b) + 0.06, full)
  const along = normalize(line)
  let side = sub(pole, scale(along, dot(pole, along)))
  if (length(side) < 1e-4) side = cross(along, [0.2, 0.1, 1])
  side = normalize(side)
  const reach = (a * a - b * b + far * far) / (2 * far)
  const lift = Math.sqrt(Math.max(0, a * a - reach * reach))
  return { joint: add(add(from, scale(along, reach)), scale(side, lift)), end: add(from, scale(along, far)) }
}

const mirrored = (f: Frame): Frame => ({ ...f, x: scale(f.x, -1) })
const back = (v: V3): V3 => scale(v, -1)

interface Trunk {
  readonly pelvis: Frame
  readonly belly: Frame
  readonly chest: Frame
}
function trunk(build: Build, pose: Pose, hips: V3 = pose.hips): Trunk {
  const pelvis = compose({ ...facingForward, at: hips }, turned(pose.hipTurn))
  const belly = compose(pelvis, turned(scale(pose.spine, 0.45), [0, build.pelvisToBelly, 0]))
  return { pelvis, belly, chest: compose(belly, turned(scale(pose.spine, 0.55), [0, build.bellyToChest, 0])) }
}
const shoulderOn = (build: Build, chest: Frame, side: 1 | -1) =>
  place(chest, [build.shoulder[0] * side, build.shoulder[1], build.shoulder[2]])
const hipOn = (build: Build, pelvis: Frame, side: 1 | -1) => place(pelvis, [build.hip * side, -0.02, 0])

/** The joints that limbs swing around, for motion along an arc. */
export function roots(build: Build, pose: Pose) {
  const { pelvis, chest } = trunk(build, pose)
  return {
    handL: shoulderOn(build, chest, 1), handR: shoulderOn(build, chest, -1),
    footL: hipOn(build, pelvis, 1), footR: hipOn(build, pelvis, -1)
  }
}

/** The sole's frame at the origin, and how high the ankle must be for no part of the foot to be below the ground. */
function stepOn(build: Build, sole: V3) {
  const frame = compose(facingForward, turned(sole))
  const drop = (y: number, z: number) => -(frame.y[1] * y + frame.z[1] * z)
  const height = Math.max(drop(-build.ankle, -0.06), drop(-build.ankle, 0.12), drop(0.02 - build.ankle, 0.17))
  return { frame, height }
}

/** Solve a pose into one frame per piece, still in fighter space. `floor` is the ground, seen from the feet. */
export function solve(build: Build, pose: Pose, floor = ground): Frame[] {
  const frames: Frame[] = parts.map(() => identity)
  const put = (name: string, frame: Frame) => {
    const i = partIndex[name]!
    frames[i] = parts[i]!.side === -1 ? mirrored(frame) : frame
  }
  const upright = Math.abs(pose.whirl[0]) < 0.05
  const legs = ([1, -1] as const).map(side => {
    const [foot, sole, knee] = side === 1
      ? [pose.footL, pose.soleL, pose.kneeL] : [pose.footR, pose.soleR, pose.kneeR]
    const step = stepOn(build, sole)
    const lift = foot[1] + build.ankle
    const ankle: V3 = [foot[0], ground + (upright ? Math.max(lift, floor - ground + step.height) : lift), foot[2]]
    return { side, ankle, knee, frame: step.frame, weight: 1 - smooth(0.01, 0.08, foot[1]) }
  })
  // A stance that is too wide for the legs sinks until both feet reach the ground.
  let hips: V3 = [pose.hips[0], pose.hips[1] + ground, pose.hips[2]]
  if (upright) {
    for (const leg of legs) {
      const joint = hipOn(build, trunk(build, pose, hips).pelvis, leg.side)
      const [dx, dz] = [joint[0] - leg.ankle[0], joint[2] - leg.ankle[2]]
      const longest = (build.thigh + build.shin) * 0.992
      const height = leg.ankle[1] + Math.sqrt(Math.max(0.04, longest * longest - dx * dx - dz * dz))
      if (joint[1] > height) hips = [hips[0], hips[1] - (joint[1] - height) * leg.weight, hips[2]]
    }
  }
  const { pelvis, belly, chest } = trunk(build, pose, hips)
  const neckAt = place(chest, [0, build.chestToNeck, 0])
  const look = compose({ ...facingForward, at: neckAt }, turned(pose.head))
  const neckUp = normalize(add(chest.y, look.y))
  put("pelvis", pelvis)
  put("belly", belly)
  put("chest", chest)
  put("neck", { ...limb(add(neckAt, neckUp), neckAt, look.z), at: neckAt })
  const head = { ...look, at: add(neckAt, scale(neckUp, build.neckToHead)) }
  put("head", head)
  put("crest", head)
  for (const { side, ankle, knee, frame } of legs) {
    const s = side === 1 ? "L" : "R"
    const [target, pole, wrist] = side === 1
      ? [pose.handL, pose.elbowL, pose.wristL] : [pose.handR, pose.elbowR, pose.wristR]
    let shoulder = shoulderOn(build, chest, side)
    const goal: V3 = [target[0], upright ? Math.max(target[1], 0.03) + ground : target[1] + ground, target[2]]
    // The shoulder blade follows an arm that reaches out.
    const line = sub(goal, shoulder)
    const span = build.upperArm + build.forearm
    shoulder = add(shoulder, scale(normalize(line), span * 0.06 * smooth(0.75, 1.1, length(line) / span)))
    const arm = bend(shoulder, goal, build.upperArm, build.forearm, pole)
    put("upperArm" + s, limb(shoulder, arm.joint, back(pole)))
    const lower = limb(arm.joint, arm.end, back(pole))
    put("forearm" + s, lower)
    const twist = compose(euler(0, wrist[1] * side, 0), euler(wrist[0], 0, wrist[2] * side))
    put("fist" + s, compose({ ...lower, at: arm.end }, twist))
    // The shoulder guard follows about half of the arm's swing.
    const rest = add(scale(chest.y, -0.8), scale(chest.x, 0.3 * side))
    const swing = add(scale(rest, 0.75), normalize(sub(arm.joint, shoulder)))
    put("shoulder" + s, limb(shoulder, add(shoulder, swing), chest.z))

    const hip = hipOn(build, pelvis, side)
    const leg = bend(hip, ankle, build.thigh, build.shin, knee)
    put("thigh" + s, limb(hip, leg.joint, knee))
    put("shin" + s, limb(leg.joint, leg.end, knee))
    put("foot" + s, { ...frame, at: leg.end })
  }
  // Where the skirt plates rest. `cloth.ts` swings them.
  put("skirtF", compose(pelvis, euler(-0.12, 0, 0, [0, -0.03, 0.115])))
  put("skirtB", compose(pelvis, euler(-0.12, Math.PI, 0, [0, -0.03, -0.115])))
  put("skirtSideL", compose(pelvis, euler(0, 0, 0.14, [0.145, -0.03, 0])))
  put("skirtSideR", compose(pelvis, euler(0, 0, -0.14, [-0.145, -0.03, 0])))
  return rest(whirl(frames, pose), floor, build.ankle)
}

/** Turn the whole body around a point. */
function whirl(frames: Frame[], { whirl: [tumble, spin], pivot }: Pose): Frame[] {
  if (Math.abs(tumble) < 1e-5 && Math.abs(spin) < 1e-5) return frames
  const centre: V3 = [pivot[0], pivot[1] + ground, pivot[2]]
  const all = compose({ ...euler(0, 0, tumble), at: centre }, euler(0, spin, 0))
  return frames.map(({ x, y, z, at }) =>
    ({ x: turn(all, x), y: turn(all, y), z: turn(all, z), at: place(all, sub(at, centre)) }))
}

const bulk = (["pelvis", "chest", "head", "forearmL", "forearmR", "shinL", "shinR"] as const).map(name => ({
  i: partIndex[name]!, middle: name === "chest" ? 0.12 : name === "head" ? 0.1 : 0,
  radius: name === "pelvis" ? 0.1 : name === "chest" ? 0.12 : name === "head" ? 0.11 : 0.045
}))
/** Lift a body that would lie deeper than the ground. */
function rest(frames: Frame[], floor: number, ankle: number): Frame[] {
  let sunk = 0
  for (const name of ["footL", "footR"] as const) {
    const f = frames[partIndex[name]!]!
    sunk = Math.max(sunk, floor - (f.at[1] - f.y[1] * ankle + Math.min(-f.z[1] * 0.05, f.z[1] * 0.1)) - 0.012)
  }
  for (const { i, middle, radius } of bulk) {
    const f = frames[i]!
    sunk = Math.max(sunk, floor - (f.at[1] + f.y[1] * middle - radius))
  }
  return sunk > 0 ? frames.map(f => ({ ...f, at: [f.at[0], f.at[1] + sunk, f.at[2]] })) : frames
}

/** Move solved frames into the world. Facing left mirrors the fighter, like a sprite sheet would. */
export function stand(frames: readonly Frame[], x: number, y: number, z: number, facing: 1 | -1): Frame[] {
  const flip = (v: V3): V3 => [v[0] * facing, v[1], v[2]]
  return frames.map(f => ({
    x: flip(f.x),
    y: flip(f.y),
    z: flip(f.z),
    at: [x + f.at[0] * facing, y + f.at[1], z + f.at[2]]
  }))
}

/** The far end of each piece that can strike, in the piece. */
export const tips = {
  fist: [0, -0.09, 0], palm: [0, -0.16, 0], foot: [0, -0.05, 0.13], head: [0, 0.12, 0.1]
} as const satisfies Record<string, V3>

/** Blend two poses, channel by channel. */
export function mixPose(a: Pose, b: Pose, t: number): Pose {
  const out: Record<string, unknown> = { openL: t < 0.5 ? a.openL : b.openL, openR: t < 0.5 ? a.openR : b.openR }
  for (const c of channels) {
    const [p, q] = [a[c], b[c]]
    out[c] = [mix(p[0], q[0], t), mix(p[1], q[1], t), mix(p[2], q[2], t)]
  }
  return out as unknown as Pose
}
