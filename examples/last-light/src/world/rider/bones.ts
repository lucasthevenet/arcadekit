import type { Vec } from "../mesh.ts"

/**
 * Where every joint is while the body stands with its arms held out and down. It is 1.8 m tall with its shoes on, faces
 * -Z and has its right hand at +X. Limbs are listed for the right side. A part named after a joint (shoulder, elbow,
 * hip, knee) turns half as far as the limb beyond it, which keeps the flesh of a sharp bend from collapsing. The wrist
 * only twists. tools/rider/body.py brings the body to these places.
 */
const trunk = {
  pelvis: [0, 0.986, 0.004],
  waist: [0, 1.071, 0.016],
  ribs: [0, 1.193, 0.022],
  chest: [0, 1.333, 0.026],
  neck: [0, 1.512, 0.014],
  head: [0, 1.636, -0.012]
} as const satisfies Record<string, Vec>

const limbs = {
  collar: [0.025, 1.472, -0.006],
  shoulder: [0.188, 1.438, -0.01],
  upper: [0.188, 1.438, -0.01],
  elbow: [0.375, 1.249, -0.016],
  fore: [0.375, 1.249, -0.016],
  wrist: [0.568, 1.054, -0.022],
  hand: [0.568, 1.054, -0.022],
  fingers: [0.649, 0.972, -0.025],
  hip: [0.095, 0.963, 0.003],
  thigh: [0.095, 0.963, 0.003],
  knee: [0.107, 0.548, -0.016],
  shin: [0.107, 0.548, -0.016],
  foot: [0.113, 0.097, 0.009],
  toes: [0.117, 0.053, -0.133]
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
