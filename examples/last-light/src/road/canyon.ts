import type { Course, Relief } from "./courses.ts"
import { crests, wave, waves } from "./relief.ts"
import { bend, build, clamp, halfWidth, lower, mix, rise, smooth, straight, table, type Segment } from "./road.ts"

// Fast from the first metre. Two bends and a long hall between high walls lead to the one place where everybody has to
// slide, then the road snakes down through the last of the rock and runs out into the open.
const segments: readonly Segment[] = [
  ...straight(20, 96, 0.2),
  ...bend(24, 74, 30, 0.18, 0.175),
  ...bend(40, -56, 34, 0.17, 0.16),
  ...straight(24, 122, 0.225),
  ...bend(28, -105, 44, 0.2, 0.19),
  ...straight(24, 66, 0.21),
  ...bend(20, 29, 40, 0.13, 0.11),
  ...straight(22, 100, 0.23),
  ...bend(24, -48, 34, 0.17, 0.16),
  ...bend(40, 58, 30, 0.165, 0.17),
  ...bend(42, -66, 34, 0.18, 0.18),
  ...straight(24, 44, 0.21),
  ...bend(26, 92, 40, 0.18, 0.17),
  ...straight(26, 190, 0.165),
  ...straight(40, 60, 0.06)
]

const road = build(segments, 272)

/** One side of the road: how high the rock was cut, how far its foot is from the asphalt, how deep the land drops. */
interface Flank {
  readonly wall: readonly (readonly [number, number])[]
  readonly foot: readonly (readonly [number, number])[]
  readonly drop: readonly (readonly [number, number])[]
}
const left: Flank = {
  wall: [
    [0, 3], [60, 7], [130, 13], [215, 8], [280, 13], [350, 21], [420, 11], [490, 0.6], [535, 1.5], [575, 14],
    [625, 21], [680, 13], [735, 4], [790, 6], [860, 17], [930, 12], [985, 4], [1040, 14], [1090, 7], [1130, 0],
    [1390, 0]
  ],
  foot: [
    [0, 5], [100, 3.4], [230, 4.4], [330, 2.9], [480, 5], [600, 3.1], [760, 5], [860, 3], [990, 4.5], [1090, 3.4],
    [1390, 5]
  ],
  drop: [[0, 0], [450, 0], [495, 1], [525, 1], [560, 0], [1095, 0], [1160, 1], [1390, 1]]
}
const right: Flank = {
  wall: [
    [0, 5], [70, 11], [150, 5], [215, 15], [300, 19], [380, 15], [450, 18], [540, 10], [585, 3.5], [640, 7],
    [700, 16], [770, 22], [840, 6], [900, 9], [960, 19], [1030, 11], [1080, 8], [1150, 3], [1250, 1.5], [1390, 1]
  ],
  foot: [
    [0, 4], [120, 3.4], [180, 5], [290, 3], [430, 3.4], [560, 5.4], [610, 6.4], [690, 3.2], [820, 5], [950, 3.1],
    [1100, 4], [1390, 6]
  ],
  drop: [[0, 0], [1390, 0]]
}

/** Everything beside the asphalt is measured from here, where its broken edge ends. */
export const edge = halfWidth + 0.35

/** The rock at one place beside the road. Its face starts `foot` metres from the edge and leans back as it rises. */
export interface Cut {
  readonly foot: number
  readonly top: number
  /** Metres back for every metre up. */
  readonly lean: number
  /** How high the rubble lies against the face. */
  readonly pile: number
}

/** Rows of a cut, one for each metre of road. */
function hew({ wall, foot }: Flank, own: number) {
  const rows = Array.from({ length: Math.ceil(road.length) + 3 }, (_, s): Cut => {
    const top = Math.max(0, table(wall, s) * (1 + 0.28 * waves(s * 0.045 + own, 2.7, 2)))
    // Whole panels of rock stand forward and others are gone.
    const forward = wave(s * 0.043 + own, 3.7) * 1.1 + wave(s * 0.12 + own, 7.7) * 0.5
    const near = Math.max(2.7, table(foot, s) - forward * smooth(2, 6, top))
    const lean = Math.min(0.4 + 0.42 * wave(s * 0.017 + own, 5.2), 5.2 / Math.max(1, top))
    const pile = 2.6 * smooth(0.05, 0.65, wave(s * 0.052 + own, 4.4)) * smooth(3, 8, top)
    return { foot: near, top, lean: Math.max(0.1, lean), pile: Math.min(pile, (near - 0.9) * 0.6) }
  })
  return (s: number): Cut => {
    const i = Math.floor(s)
    const [a, b] = [rows[i]!, rows[i + 1]!]
    const t = s - i
    return {
      foot: mix(a.foot, b.foot, t),
      top: mix(a.top, b.top, t),
      lean: mix(a.lean, b.lean, t),
      pile: mix(a.pile, b.pile, t)
    }
  }
}
const cuts = [hew(left, 17), hew(right, 0)] as const
export const cut = (s: number, side: -1 | 1) => cuts[side < 0 ? 0 : 1](s)

/** The land rises this far behind the face. The beds of rock that the picture shows fill what lies between. */
export const behind = 1.5

/** The cut: a sandy shoulder, a heap of what fell down, and a face that goes up to a worn edge. */
function profile(s: number, u: number) {
  const out = Math.abs(u)
  if (out <= edge) return -0.02 - 0.05 * smooth(halfWidth - 0.05, edge, out)
  const side = u < 0 ? -1 : 1
  const own = u < 0 ? 17 : 0
  const { foot, top, lean, pile } = cut(s, side)
  const d = out - edge
  const lumps = waves(s * 0.42 + own, u * 0.42, 3) * 0.2 * smooth(0.9, 3, d)
  const inside = rise(d - foot - behind, 0.4)
  const face = top > 0.1 ? lower(inside / lean, top + 0.07 * inside, Math.min(1.6, top)) * smooth(0.1, 1.5, top) : 0
  const heap = rise(pile - 0.62 * Math.max(0, foot + 0.5 - d), 0.25)
  const fall = table((side < 0 ? left : right).drop, s) * 0.6 * rise(d - 6, 2.5)
  return -0.07 - 0.02 * d + Math.max(face, heap) + lumps - fall
}

/** High, dry country in broad steps. The road has cut its way through it, and what lies beyond stands as mesas. */
const relief: Relief = {
  land(x, z, { rim, u, wild }) {
    const out = Math.max(0, Math.abs(u) - 20)
    const gully = 1 - crests(x * 0.009 + 5, z * 0.009, 4)
    const humps = waves(x * 0.03 + 3, z * 0.03, 4)
    const climb = 26 * (1 - Math.exp((-out * 0.2) / 26)) * (0.75 + 0.5 * wave(x * 0.008, z * 0.008 + 6))
    const beside = rim + climb - gully * Math.min(8, out * 0.12) + humps * Math.min(3, 0.6 + out * 0.05)
    if (wild === 0) return beside
    // The floor of the wide valley falls the way the road does. Mesas stand on it in terraces: steep where a hard bed
    // breaks off, flat on top of it.
    const floor = 232 + 0.21 * clamp(z, -1060, 300)
    const rough = floor + 250 * smooth(-0.1, 0.42, waves(x * 0.00095 + 12, z * 0.00095 + 5, 4)) + 10 * humps
    const beds = rough / 46
    const step = beds - Math.floor(beds)
    return mix(beside, rough + 46 * (smooth(0.58, 0.82, step) - step) - 6 * gully, wild)
  }
}

// The camera changes sides for the left bends, so that the wall does not hide the way out of them.
const side = [
  [0, 1.5], [185, 1.5], [215, -0.7], [250, -0.7], [300, 1.6], [560, 1.6], [735, 1.5], [765, -0.7], [800, -0.7],
  [835, 1.4], [1390, 1.6]
] as const
const lift = [
  [0, 1.08], [185, 1.08], [215, 0.9], [250, 0.9], [300, 1.1], [735, 1.1], [765, 0.9], [800, 0.9], [835, 1.1],
  [1390, 1.12]
] as const

// The sun stands high on the left. It strikes the right wall and leaves the left one and half of the road in the shade.
const height = (34 * Math.PI) / 180
const azimuth = (-66 * Math.PI) / 180

export const canyon: Course = {
  id: "canyon",
  title: "Red Cut",
  road,
  start: 60,
  finish: 1150,
  stop: 1245,
  profile,
  relief,
  view: s => [table(side, s), table(lift, s)],
  evening: {
    sun: [Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height)],
    sunlight: [9.9, 6.6, 3.8],
    zenith: [0.14, 0.27, 0.52],
    horizon: [0.62, 0.66, 0.7],
    glow: [0.95, 0.85, 0.68],
    ground: [0.34, 0.23, 0.165],
    clouds: { cover: [0.5, 0.66], base: 1900, depth: 800, size: 2000, ice: 0.8, seed: 0.41 },
    shelter: 0.4,
    haze: 0.0002,
    hazeDepth: 500,
    hazeLevel: 0,
    shafts: 0.6,
    wind: [0.5, -0.87, 4]
  }
}
