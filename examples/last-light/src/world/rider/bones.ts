import type { Vec } from "../mesh.ts"

/**
 * Where every joint is while the body stands with its arms held out and down. It is 1.75 m tall, faces -Z and has its
 * right hand at +X. Limbs are listed for the right side. A part named after a joint (shoulder, elbow, hip, knee) turns
 * half as far as the limb beyond it, which keeps the flesh of a sharp bend from collapsing. The wrist only twists.
 */
const trunk = {
  pelvis: [0, 0.95, 0.005],
  waist: [0, 1.045, 0.012],
  ribs: [0, 1.17, 0.018],
  chest: [0, 1.3, 0.012],
  neck: [0, 1.475, 0.018],
  head: [0, 1.565, 0]
} as const satisfies Record<string, Vec>

const limbs = {
  collar: [0.025, 1.42, 0.005],
  shoulder: [0.184, 1.4, 0.012],
  upper: [0.184, 1.4, 0.012],
  elbow: [0.383, 1.201, 0.02],
  fore: [0.383, 1.201, 0.02],
  wrist: [0.564, 1.02, 0],
  hand: [0.564, 1.02, 0],
  fingers: [0.632, 0.952, -0.008],
  hip: [0.093, 0.925, 0.005],
  thigh: [0.093, 0.925, 0.005],
  knee: [0.108, 0.505, -0.005],
  shin: [0.108, 0.505, -0.005],
  foot: [0.116, 0.078, 0.025],
  toes: [0.124, 0.03, -0.105]
} as const satisfies Record<string, Vec>

const board = {
  deck: [0, 0, 0],
  nose: [0, 0, 0],
  tail: [0, 0, 0],
  wheel0: [0, 0, 0],
  wheel1: [0, 0, 0],
  wheel2: [0, 0, 0],
  wheel3: [0, 0, 0]
} as const satisfies Record<string, Vec>

export type Side = "L" | "R"
export type Trunk = keyof typeof trunk
export type Limb = keyof typeof limbs
export type Bone = Trunk | `${Limb}${Side}` | keyof typeof board

const mirrored = ([x, y, z]: Vec): Vec => [-x, y, z]
export const rest = Object.fromEntries([
  ...Object.entries(trunk),
  ...Object.entries(limbs).flatMap(([name, at]) => [
    [`${name}L`, mirrored(at)],
    [`${name}R`, at]
  ]),
  ...Object.entries(board)
]) as Record<Bone, Vec>

export const bones = Object.keys(rest) as readonly Bone[]
export const boneIndex = Object.fromEntries(bones.map((name, i) => [name, i])) as Record<Bone, number>

const far = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export const lengths = {
  upper: far(limbs.upper, limbs.fore),
  fore: far(limbs.fore, limbs.hand),
  thigh: far(limbs.thigh, limbs.shin),
  shin: far(limbs.shin, limbs.foot)
} as const

/** Metres from the road to the top of the deck, from the middle of the board to an axle, and to a wheel. */
export const deckHeight = 0.112
export const axle = 0.335
export const track = 0.108
export const wheelRadius = 0.036
