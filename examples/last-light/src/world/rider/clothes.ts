import { smooth } from "../../road/road.ts"
import { add, scale, sub, unit, type Vec } from "../mesh.ts"
import { rest, type Bone } from "./bones.ts"
import { ball, bar, between, both, join, loft, plane, type Cast, type Field, type Row } from "./form.ts"

/**
 * What a point of the body is made of. The number is stored in the vertex and read back in rider.wgsl. Cloth comes
 * first.
 */
export const Stuff = {
  shirt: 0, jeans: 1, skin: 2, glove: 3, shoe: 4, helmet: 5, grip: 6, wood: 7, metal: 8, wheel: 9, puck: 10
} as const
export type Stuff = (typeof Stuff)[keyof typeof Stuff]

/** A stretch of a bone that flesh hangs on. A vertex belongs to the nearest one before the borders are smoothed. */
export type Hold = readonly [bone: Bone, from: Vec, to: Vec, radius: number]

export interface Garment extends Cast {
  readonly stuff: Stuff
  readonly holds: readonly Hold[]
  /** Metres over which one bone hands over to the next. 0 for what cannot bend. */
  readonly give: number
}

const length = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z)
const right: Vec = [1, 0, 0]
const front: Vec = [0, 0, -1]
const { shoulderR: S, elbowR: E, wristR: W, footR: A } = rest

/** The same outline on the right and on the left. */
const even = (rows: readonly (readonly [number, number, number, number])[]): readonly Row[] =>
  rows.map(([at, side, fore, back]) => [at, side, side, fore, back])

const mirror = (holds: readonly Hold[]): readonly Hold[] =>
  holds.flatMap(([bone, from, to, radius]) => [
    [bone, from, to, radius] as const,
    [
      bone.replace(/R$/, "L") as Bone,
      [-from[0], from[1], from[2]] as const,
      [-to[0], to[1], to[2]] as const,
      radius
    ] as const
  ])

// ---- the tee: it hangs from the shoulders and the blades and is wide at the hem
const armway = unit(sub(E, S))
const sleeve = 0.245
const tee = join(
  0.05,
  loft([0, 0.82, 0.005], [0, 1.52, 0.012], right, front, even([
    [0, 0.21, 0.142, 0.176],
    [0.18, 0.203, 0.14, 0.162],
    [0.36, 0.196, 0.138, 0.14],
    [0.52, 0.203, 0.144, 0.143],
    [0.64, 0.208, 0.15, 0.147],
    [0.74, 0.203, 0.142, 0.143],
    [0.82, 0.186, 0.118, 0.13],
    [0.88, 0.152, 0.092, 0.112],
    [0.93, 0.104, 0.072, 0.09],
    [0.97, 0.076, 0.066, 0.075],
    [1, 0.07, 0.066, 0.07]
  ]), 2.35),
  both(ball([0.092, 1.31, 0.092], [0.085, 0.12, 0.066])),
  both(loft(add(S, scale(armway, -0.03)), add(S, scale(armway, sleeve + 0.03)), [0, 0, 1], [0.7, 0.7, 0], [
    [0, 0.056, 0.056, 0.036, 0.06],
    [0.16, 0.071, 0.07, 0.052, 0.074],
    [0.45, 0.077, 0.075, 0.06, 0.086],
    [1, 0.085, 0.081, 0.063, 0.1]
  ], 2.1))
)
const teeOpen: Field = (() => {
  const hem = plane([0, 0.845, 0], [0, -1, 0])
  const wrist = plane(add(S, scale(armway, sleeve)), armway)
  const cuff = both((x, y, z) => Math.min(wrist(x, y, z), x - 0.245))
  const neck = plane([0, 1.493, 0.03], [0, 1, -0.36])
  // The hem dips a little behind, as the tail of a shirt does.
  return (x, y, z) => {
    const tail = 0.012 * Math.sign(z) * Math.min(1, Math.abs(z) / 0.1)
    return Math.max(hem(x, y + tail, z), cuff(x, y, z), neck(x, y, z))
  }
})()

// ---- jeans, straight and a little long, so that they pile up on the shoes
const leg = loft([0.085, 0.97, 0.005], [0.115, 0.028, 0.026], right, front, [
  [0, 0.09, 0.07, 0.085, 0.1],
  [0.1, 0.092, 0.08, 0.092, 0.102],
  [0.22, 0.089, 0.084, 0.095, 0.09],
  [0.36, 0.078, 0.077, 0.09, 0.073],
  [0.49, 0.069, 0.069, 0.085, 0.058],
  [0.6, 0.066, 0.065, 0.078, 0.062],
  [0.7, 0.065, 0.064, 0.072, 0.068],
  [0.84, 0.062, 0.061, 0.066, 0.064],
  [0.94, 0.064, 0.063, 0.071, 0.066],
  [1, 0.067, 0.066, 0.078, 0.07]
], 2.2)
const seat = join(
  0.05,
  loft([0, 0.83, 0.005], [0, 1.05, 0.008], right, front, even([
    [0, 0.12, 0.07, 0.07],
    [0.3, 0.165, 0.1, 0.115],
    [0.55, 0.168, 0.108, 0.122],
    [1, 0.152, 0.106, 0.11]
  ]), 2.3),
  both(ball([0.076, 0.905, 0.066], [0.088, 0.1, 0.084]))
)
const cut = join(0.035, both(leg), seat)
/** What the tee hides is made thinner, so that it never shows through a fold. */
const jeans: Field = (x, y, z) => cut(x, y, z) + 0.017 * smooth(0.85, 0.92, y)
const jeansOpen: Field = (() => {
  const waist = plane([0, 1.03, 0], [0, 1, 0])
  const cuff = plane([0, 0.05, A[2]], [0, -1, -0.22])
  return (x, y, z) => Math.max(waist(x, y, z), cuff(x, y, z))
})()

// ---- bare arms and the neck
const across: Vec = [0, 0, -1]
const over: Vec = [0.7, 0.7, 0]
const arm = join(
  0.02,
  loft(between(S, E, 0.2), between(E, W, 1.06), across, over, [
    [0, 0.047, 0.05, 0.047, 0.046],
    [0.2, 0.044, 0.056, 0.043, 0.044],
    [0.36, 0.034, 0.053, 0.038, 0.041],
    [0.45, 0.029, 0.052, 0.036, 0.038],
    [0.54, 0.034, 0.053, 0.042, 0.042],
    [0.63, 0.036, 0.048, 0.043, 0.041],
    [0.78, 0.032, 0.037, 0.034, 0.033],
    [0.92, 0.028, 0.03, 0.023, 0.023],
    [1, 0.029, 0.028, 0.021, 0.021]
  ]),
  ball(add(E, [0.004, 0.002, 0.026]), [0.02, 0.022, 0.016])
)
// The sleeve hides the rest of the arm.
const armOpen = plane(between(S, E, 0.5), scale(armway, -1))
const neck = join(
  0.03,
  bar([0, 1.44, 0.03], [0, 1.6, 0.012], 0.06, 0.057),
  both(bar([0.02, 1.47, 0.033], [0.068, 1.455, 0.022], 0.04, 0.026))
)

// ---- gloves: the palm faces the thigh, the fingers bend round it, and a puck sits on the heel of the hand
const handway = unit(sub(W, E))
/** The way the palm looks, and the way the thumb points. */
const palm = unit([-0.72, -0.66, -0.2])
const thumb = unit([0.12, -0.16, -1])
const hand = (along: number, side: number, down: number): Vec =>
  add(W, add(scale(handway, along), add(scale(thumb, side), scale(palm, down))))
const finger = (side: number, reach: number, thick: number) => {
  const knuckle = hand(0.088, side, 0.002)
  const middle = hand(0.088 + reach * 0.48, side * 1.05, 0.012)
  const last = hand(0.088 + reach * 0.8, side * 1.05, 0.036)
  const end = hand(0.088 + reach * 0.86, side * 1.02, 0.062)
  return join(
    0.006,
    bar(knuckle, middle, thick, thick * 0.96),
    bar(middle, last, thick * 0.96, thick * 0.9),
    bar(last, end, thick * 0.9, thick * 0.78)
  )
}
const glove = join(
  0.012,
  loft(hand(-0.035, 0, 0), hand(0.1, 0, 0), thumb, palm, [
    [0, 0.033, 0.033, 0.026, 0.025],
    [0.25, 0.034, 0.034, 0.025, 0.024],
    [0.5, 0.041, 0.041, 0.024, 0.018],
    [0.85, 0.044, 0.045, 0.02, 0.015],
    [1, 0.042, 0.043, 0.014, 0.013]
  ], 2.5),
  finger(0.033, 0.082, 0.0105),
  finger(0.011, 0.092, 0.011),
  finger(-0.011, 0.086, 0.0107),
  finger(-0.032, 0.07, 0.0098),
  bar(hand(0.02, 0.03, 0.008), hand(0.055, 0.062, 0.022), 0.0165, 0.013),
  bar(hand(0.055, 0.062, 0.022), hand(0.088, 0.07, 0.034), 0.0125, 0.0105)
)
const puckAt = hand(0.045, 0, 0.034)
const puck: Field = (() => {
  const flat = plane(puckAt, palm)
  const [px, py, pz] = palm
  return (x, y, z) => {
    const d = flat(x, y, z)
    const r = length(x - puckAt[0] - px * d, y - puckAt[1] - py * d, z - puckAt[2] - pz * d) - 0.036
    const [a, b] = [r + 0.004, Math.abs(d) - 0.007]
    return Math.min(Math.max(a, b), 0) + length(Math.max(a, 0), Math.max(b, 0), 0) - 0.004
  }
})()

// ---- sneakers
const heel: Vec = [A[0] - 0.004, 0, 0.088]
const tip: Vec = [0.137, 0, -0.205]
const last = unit(sub(tip, heel))
const up: Vec = [0, 1, 0]
const sole = loft(add(heel, [0, 0.016, 0]), add(tip, [0, 0.016, 0]), [1, 0, 0], up, [
  [0, 0.018, 0.018, 0.016, 0.016],
  [0.06, 0.034, 0.033, 0.016, 0.016],
  [0.25, 0.037, 0.036, 0.015, 0.016],
  [0.45, 0.041, 0.037, 0.014, 0.016],
  [0.72, 0.05, 0.047, 0.014, 0.016],
  [0.9, 0.038, 0.042, 0.015, 0.015],
  [1, 0.014, 0.018, 0.012, 0.012]
], 4)
const raised: Vec = [0, 0.022, 0]
const upperStart = add(heel, add(raised, scale(last, 0.006)))
const upperEnd = add(tip, add(raised, scale(last, -0.012)))
const upper = loft(upperStart, upperEnd, [1, 0, 0], up, [
  [0, 0.018, 0.018, 0.045, 0.01],
  [0.07, 0.033, 0.032, 0.068, 0.012],
  [0.22, 0.036, 0.035, 0.074, 0.012],
  [0.38, 0.037, 0.035, 0.066, 0.012],
  [0.55, 0.042, 0.038, 0.048, 0.012],
  [0.76, 0.046, 0.043, 0.036, 0.012],
  [0.92, 0.035, 0.036, 0.029, 0.012],
  [1, 0.014, 0.016, 0.014, 0.01]
], 2.3)
const shoe = join(0.004, sole, join(0.012, upper, bar(add(A, [0, -0.01, 0.006]), add(A, [0, 0.012, 0.01]), 0.04, 0.041)))

// ---- a full-face helmet. The shader draws its visor.
const shell = join(
  0.07,
  ball([0, 1.672, 0.008], [0.121, 0.124, 0.146]),
  loft([0, 1.52, 0], [0, 1.68, 0], right, front, even([
    [0, 0.094, 0.142, 0.1],
    [0.35, 0.106, 0.156, 0.122],
    [0.7, 0.116, 0.15, 0.142],
    [1, 0.112, 0.13, 0.14]
  ]), 2.25)
)
const helmetOpen = plane([0, 1.532, 0], [0, -1, -0.12])
export const shirt: Garment = {
  stuff: Stuff.shirt,
  field: tee,
  open: teeOpen,
  low: [-0.46, 0.81, -0.2],
  high: [0.46, 1.55, 0.24],
  cell: 0.0095,
  give: 0.034,
  holds: [
    ["pelvis", [0, 0.78, 0], [0, 0.98, 0], 0.12],
    ["waist", [0, 1.0, 0], [0, 1.09, 0], 0.12],
    ["ribs", [0, 1.11, 0], [0, 1.23, 0], 0.12],
    ["chest", [0, 1.25, 0], [0, 1.47, 0], 0.13],
    ...mirror([
      ["collarR", [0.09, 1.44, 0], [0.145, 1.44, 0], 0.06],
      ["shoulderR", add(S, [-0.03, 0.01, 0]), add(S, [0.012, -0.012, 0]), 0.075],
      ["upperR", between(S, E, 0.16), E, 0.075]
    ])
  ]
}
const trousers: Garment = {
  stuff: Stuff.jeans,
  field: jeans,
  open: jeansOpen,
  low: [-0.22, 0.02, -0.14],
  high: [0.22, 1.05, 0.19],
  cell: 0.0095,
  give: 0.032,
  holds: [
    ["pelvis", [0, 0.95, 0.02], [0, 1.05, 0], 0.13],
    ...mirror([
      ["hipR", [0.09, 0.9, 0], [0.095, 0.865, 0], 0.09],
      ["thighR", [0.097, 0.83, 0], [0.106, 0.56, 0], 0.075],
      ["kneeR", [0.107, 0.53, 0], [0.108, 0.48, 0], 0.075],
      ["shinR", [0.109, 0.45, 0], [0.116, 0.05, 0.025], 0.07]
    ])
  ]
}
const bareNeck: Garment = {
  stuff: Stuff.skin,
  field: neck,
  open: plane([0, 1.6, 0], [0, 1, 0]),
  low: [-0.18, 1.4, -0.08],
  high: [0.18, 1.64, 0.12],
  cell: 0.0085,
  give: 0.02,
  holds: [
    ["chest", [0, 1.3, 0], [0, 1.45, 0.02], 0.1],
    ["neck", [0, 1.485, 0.02], [0, 1.545, 0.01], 0.06],
    ["head", [0, 1.58, 0], [0, 1.65, 0], 0.06]
  ]
}
const helmet: Garment = {
  stuff: Stuff.helmet,
  field: shell,
  open: helmetOpen,
  low: [-0.17, 1.47, -0.2],
  high: [0.17, 1.83, 0.2],
  cell: 0.0068,
  give: 0,
  holds: [["head", [0, 1.6, 0], [0, 1.7, 0], 0.1]]
}

/** What there is twice, on the right side. */
const paired: readonly Garment[] = [
  {
    stuff: Stuff.skin,
    field: arm,
    open: armOpen,
    low: [0.2, 0.99, -0.08],
    high: [0.63, 1.46, 0.09],
    cell: 0.0075,
    give: 0.022,
    holds: [
      ["upperR", S, between(S, E, 0.88), 0.045],
      ["elbowR", between(S, E, 0.95), between(E, W, 0.05), 0.045],
      ["foreR", between(E, W, 0.14), between(E, W, 0.42), 0.04],
      ["wristR", between(E, W, 0.76), hand(-0.012, 0, 0), 0.03],
      ["handR", hand(0.012, 0, 0), hand(0.05, 0, 0), 0.03]
    ]
  },
  {
    stuff: Stuff.glove,
    field: glove,
    low: [0.51, 0.82, -0.14],
    high: [0.76, 1.12, 0.09],
    cell: 0.0048,
    give: 0.011,
    holds: [
      ["wristR", hand(-0.035, 0, 0), hand(-0.01, 0, 0), 0.03],
      ["handR", hand(0.012, 0, 0), hand(0.07, 0, 0), 0.03],
      ["fingersR", hand(0.115, 0, 0.01), hand(0.16, 0, 0.03), 0.02]
    ]
  },
  {
    stuff: Stuff.puck,
    field: puck,
    low: [0.5, 0.92, -0.08],
    high: [0.66, 1.06, 0.06],
    cell: 0.0045,
    give: 0,
    holds: [["handR", W, W, 0.1]]
  },
  {
    stuff: Stuff.shoe,
    field: shoe,
    low: [0.05, -0.01, -0.24],
    high: [0.2, 0.15, 0.13],
    cell: 0.0062,
    give: 0.02,
    holds: [
      ["footR", heel, between(heel, tip, 0.58), 0.05],
      ["toesR", between(heel, tip, 0.76), tip, 0.05]
    ]
  }
]

/** Everything the rider wears. `fine` is 1 up close and 2 far away. */
export const wardrobe = (fine: number): readonly (Garment & { readonly pair: boolean })[] => [
  ...[shirt, trousers, bareNeck, helmet].map(one => ({ ...one, cell: one.cell * fine, pair: false })),
  ...paired.map(one => ({ ...one, cell: one.cell * fine, pair: true }))
]
