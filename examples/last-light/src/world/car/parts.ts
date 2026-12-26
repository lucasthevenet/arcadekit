import { add, cross, scale, sub, unit, type Surface, type Vec } from "../mesh.ts"
import { card, egg, lay, pad, spin, spot, sweep, type Block, type Builder, type Face, type Flat } from "./block.ts"
import { chrome, cloth, headlamp, number, rubber, shadow, skin, steel, vinyl } from "./finish.ts"

/** Where a wheel sits under the body, and the opening cut around it. */
export interface Axle {
  readonly z: number
  /** The middle of the opening, which may lie below the middle of the wheel. */
  readonly y: number
  readonly opening: number
}

export type Width = (y: number, z: number) => number
export const both = [-1, 1] as const

/** The rolled lip around a wheel opening, and the dark hollow behind it. */
export function arch(mesh: Builder, width: Width, { z, y, opening }: Axle, sill: (z: number) => number, lip: Surface) {
  const inner = 0.46
  // The lip runs out where the body curls under.
  const start = Math.asin((sill(z - opening) + 0.03 - y) / opening)
  const end = Math.PI - Math.asin((sill(z + opening) + 0.03 - y) / opening)
  for (const side of both) {
    const ring = (r: number, out: (y: number, z: number) => number) =>
      Array.from({ length: 25 }, (_, i): Vec => {
        const angle = start + ((end - start) * i) / 24
        const [py, pz] = [y + Math.sin(angle) * r, z - Math.cos(angle) * r]
        return [side * out(py, pz), py, pz]
      })
    const on = (lift: number) => (py: number, pz: number) => width(py, pz) + lift
    mesh.sheet(
      [
        ring(opening + 0.034, on(-0.001)),
        ring(opening + 0.024, on(0.007)),
        ring(opening + 0.01, on(0.013)),
        ring(opening, on(0.012)),
        ring(opening - 0.006, on(0.004)),
        ring(opening - 0.007, on(-0.045))
      ],
      lip,
      { flip: side < 0 }
    )
    mesh.sheet([ring(opening + 0.003, on(-0.03)), ring(opening + 0.003, () => inner)], shadow, { flip: side < 0 })
    mesh.sheet([ring(opening + 0.003, () => inner), ring(0.02, () => inner)], shadow, { flip: side < 0 })
  }
}

/** A round lamp in a bright ring. */
export function beam(mesh: Builder, host: Block, [x, y]: Flat, radius: number, ring = chrome) {
  const { p, n } = spot(host, "front", [x, y])
  // The lens looks straight ahead even where the body curves away.
  const way = unit(add(scale(n, 0.35), [0, 0, -0.65]))
  const rim: readonly Flat[] = [[1.24, -0.03], [1.24, 0.012], [1.16, 0.026], [1.06, 0.024], [1, 0.01]]
  spin(mesh, p, way, rim.map(([r, h]): Flat => [r * radius, h]), 32, ring)
  spin(mesh, p, way, [[radius, 0.008], [radius * 0.85, 0.017], [radius * 0.6, 0.025], [radius * 0.3, 0.03], [0.0005, 0.032]], 32, headlamp)
  return { at: add(p, scale(way, 0.04)), way }
}

const bumperProfile: readonly Flat[] = [
  [-0.02, 0.052], [0.018, 0.05], [0.034, 0.03], [0.037, 0.012], [0.03, 0],
  [0.037, -0.012], [0.034, -0.032], [0.016, -0.054], [-0.02, -0.056], [-0.03, 0]
]

/** A pressed bar that wraps around a corner of the body on both sides. */
export function bumper(mesh: Builder, end: "front" | "back", y: number, half: number, z: number, wrap: number, surface = chrome, size = 1) {
  const ahead = end === "front" ? -1 : 1
  const corner = 0.13
  const path: Vec[] = [[half, y, z - ahead * wrap], [half + 0.004, y, z - ahead * (wrap * 0.6)]]
  for (let i = 0; i <= 5; i++) {
    const angle = (i / 5) * (Math.PI / 2)
    path.push([half - corner + Math.cos(angle) * corner, y, z - ahead * (corner + 0.05) + ahead * Math.sin(angle) * corner])
  }
  for (const x of [0.62, 0.4, 0.2]) path.push([x * half, y, z - ahead * 0.05 * (x * x)])
  const other = path.slice().reverse().map(([x, py, pz]): Vec => [-x, py, pz])
  const whole: Vec[] = [...path, [0, y, z], ...other]
  sweep(mesh, end === "front" ? whole : whole.reverse(), bumperProfile.map(([a, b]): Flat => [a * size, b * size]), surface)
}

export function licence(mesh: Builder, at: Vec, n: Vec) {
  card(mesh, at, n, 0.31, 0.155, number)
  const right = unit(cross([0, 1, 0], n))
  const back = add(at, scale(n, -0.006))
  const up = cross(n, right)
  const frame = [[-0.162, -0.084], [0.162, -0.084], [0.162, 0.084], [-0.162, 0.084], [-0.162, -0.084]] as const
  mesh.tube(frame.map(([a, b]) => add(back, add(scale(right, a), scale(up, b)))), () => 0.007, 6, steel)
}

/** Glass has to be kept clear of rain even on a dry coast. */
export function wiper(mesh: Builder, host: Block, pivot: Flat, tip: Flat) {
  const { p, n } = spot(host, "front", pivot)
  const end = spot(host, "front", tip)
  const middle = spot(host, "front", [(pivot[0] + tip[0]) / 2, (pivot[1] + tip[1]) / 2])
  mesh.tube([p, add(p, scale(n, 0.022)), add(middle.p, scale(middle.n, 0.03))], () => 0.006, 5, steel)
  const blade = ([0.12, 0.35, 0.6, 0.85, 1] as const).map(t => {
    const at = spot(host, "front", [pivot[0] + (tip[0] - pivot[0]) * t, pivot[1] + (tip[1] - pivot[1]) * t])
    return add(at.p, scale(at.n, 0.012))
  })
  mesh.tube(blade, () => 0.006, 5, rubber)
  mesh.tube([add(middle.p, scale(middle.n, 0.03)), add(end.p, scale(end.n, 0.014))], () => 0.004, 5, steel)
}

/** A mirror on a stalk at the foot of the windscreen. */
export function mirror(mesh: Builder, foot: Vec, side: number, surface: Surface, tall = false) {
  const at: Vec = [foot[0] + side * 0.13, foot[1] + (tall ? 0.16 : 0.085), foot[2] - 0.01]
  const [w, h] = tall ? [0.075, 0.13] : [0.09, 0.052]
  mesh.tube([foot, add(foot, [side * 0.05, 0.03, 0]), add(at, [-side * 0.02, -h * 0.7, -0.01])], () => 0.009, 7, chrome)
  if (tall) mesh.tube([add(foot, [0, 0.26, 0.01]), add(at, [-side * 0.02, h * 0.7, -0.01])], () => 0.007, 7, chrome)
  const shell: Block = {
    low: [at[0] - w, at[1] - h, at[2] - 0.035],
    high: [at[0] + w, at[1] + h, at[2] + 0.02],
    radius: 0.026,
    grain: 0.05
  }
  lay(mesh, shell, (_, face) => (face === "back" ? rubber : surface))
  const glass: Surface = { ...chrome, rough: 0.04 }
  card(mesh, add(at, [0, 0, 0.0215]), [0, 0, 1], (w - 0.012) * 2, (h - 0.012) * 2, glass)
}

/** A pull handle over a dished recess. */
export function handle(mesh: Builder, host: Block, face: "left" | "right", [z, y]: Flat, surface = chrome) {
  pad(mesh, host, face, [z - 0.075, y - 0.012, z + 0.06, y + 0.012], 0.034, 0.011, surface)
  pad(mesh, host, face, [z - 0.09, y - 0.017, z - 0.06, y + 0.017], 0.02, 0.008, surface)
}

/** Thin bright wire along the edge of a roof or a window. */
export function trim(mesh: Builder, host: Block, face: Face, points: readonly Flat[], radius: number, lift: number, surface = chrome) {
  mesh.tube(points.map(at => {
    const { p, n } = spot(host, face, at)
    return add(p, scale(n, lift))
  }), () => radius, 6, surface)
}

export interface WheelStyle {
  readonly radius: number
  readonly width: number
  readonly rim: Surface
  /** Radius of the bright cap in the middle. */
  readonly cap: number
  readonly slots: number
  readonly band?: boolean
}

/** One wheel. It turns around Y, and Y points away from the car. */
export function wheel(mesh: Builder, { radius: r, width, rim, cap, slots, band = false }: WheelStyle) {
  const h = width / 2
  const bead = r * 0.62
  const round = 40
  const up: Vec = [0, 1, 0]
  const tyre: Flat[] = [
    [bead, -h * 0.72], [r * 0.72, -h * 0.98], [r * 0.86, -h], [r * 0.955, -h * 0.9], [r * 0.99, -h * 0.72],
    [r, -h * 0.4], [r * 0.985, -h * 0.34], [r * 0.985, -h * 0.28], [r, -h * 0.22],
    [r, h * 0.22], [r * 0.985, h * 0.28], [r * 0.985, h * 0.34], [r, h * 0.4],
    [r * 0.99, h * 0.72], [r * 0.955, h * 0.9], [r * 0.86, h], [r * 0.79, h * 1.02], [r * 0.72, h * 0.98], [bead, h * 0.72]
  ]
  spin(mesh, [0, 0, 0], up, tyre, round, rubber)
  if (band) {
    const white: Surface = { color: [0.55, 0.53, 0.48], rough: 0.7 }
    spin(mesh, [0, 0.002, 0], up, [[r * 0.82, h * 1.012], [r * 0.79, h * 1.021], [r * 0.76, h * 1.008]], round, white)
  }
  // The dish of the rim, with slots pressed into it.
  const deep = (row: number, column: number) => row > 1 && row < 5 && slots > 0 && Math.floor((column / round) * slots * 2) % 2 === 0
  const dish: Flat[] = [
    [bead * 1.03, h * 0.7], [bead * 0.98, h * 0.82], [bead * 0.9, h * 0.62], [bead * 0.86, h * 0.36],
    [bead * 0.74, h * 0.34], [bead * 0.62, h * 0.4], [cap, h * 0.5], [cap * 0.9, h * 0.52]
  ]
  spin(mesh, [0, 0, 0], up, dish, round, (row, column) => (deep(row, column) ? shadow : row < 2 ? steel : rim))
  const dome: Flat[] = [
    [cap, h * 0.46], [cap * 0.98, h * 0.66], [cap * 0.86, h * 0.82],
    [cap * 0.6, h * 0.92], [cap * 0.3, h * 0.96], [0.0005, h * 0.97]
  ]
  spin(mesh, [0, 0, 0], up, dome, round, chrome)
  spin(mesh, [0, 0, 0], [0, -1, 0], [[bead, h * 0.6], [bead * 0.5, h * 0.3], [0.0005, h * 0.3]], 20, shadow)
}

/** A bench with a leaning back. `at` is the middle of the seat where cushion and back meet. */
export function bench(mesh: Builder, at: Vec, half: number, color: Vec, height = 0.52) {
  const surface = vinyl(color)
  const [x, y, z] = at
  const seat: Block = {
    low: [x - half, y - 0.16, z - 0.5],
    high: [x + half, y, z + 0.02],
    radius: 0.05,
    grain: 0.2,
    warp: p => [p[0], p[1] - (p[2] - z) * 0.16, p[2]]
  }
  const back: Block = {
    low: [x - half, y - 0.1, z - 0.02],
    high: [x + half, y + height, z + 0.12],
    radius: 0.055,
    grain: 0.2,
    warp: p => [p[0], p[1], p[2] + (p[1] - y) * 0.24]
  }
  lay(mesh, seat, surface)
  lay(mesh, back, surface)
}

/** Whoever drives. Seen through glass, so a clear outline counts for more than a face. */
export function driver(mesh: Builder, hips: Vec, hands: Vec, shirt: Vec, hat: Vec | null) {
  const top = cloth(shirt)
  const lean = (p: Vec): Vec => [p[0], p[1], p[2] + (p[1] - hips[1]) * 0.16]
  const [x, y, z] = hips
  lay(mesh, { low: [x - 0.19, y - 0.06, z - 0.1], high: [x + 0.19, y + 0.54, z + 0.12], radius: 0.1, grain: 0.08, warp: p => {
    const t = Math.min(1, Math.max(0, (p[1] - y) / 0.54))
    return lean([x + (p[0] - x) * (0.86 + 0.34 * t - 0.42 * t ** 6), p[1], p[2]])
  } }, top)
  const neck = lean([x, y + 0.55, z + 0.02])
  mesh.tube([neck, add(neck, [0, 0.1, -0.012])], () => 0.056, 10, skin)
  const head = add(neck, [0, 0.185, -0.03])
  egg(mesh, head, [0, 1, 0.12], 0.086, 0.122, skin)
  egg(mesh, add(head, [0, 0.0, -0.085]), [0, 1, -0.3], 0.016, 0.03, skin, 6, 8)
  const hair = cloth([0.05, 0.032, 0.02])
  egg(mesh, add(head, [0, 0.032, 0.034]), [0, 1, 0.34], 0.093, 0.106, hair)
  if (hat) {
    const felt = cloth(hat)
    const crown: readonly Flat[] = [[0.098, -0.004], [0.099, 0.03], [0.088, 0.065], [0.05, 0.086], [0.0005, 0.09]]
    const peak = { low: add(head, [-0.075, 0.048, -0.185]), high: add(head, [0.075, 0.06, -0.05]), radius: 0.005, grain: 0.05 }
    spin(mesh, add(head, [0, 0.055, 0.005]), [0, 1, -0.06], crown, 18, felt)
    lay(mesh, peak, felt)
  }
  for (const side of both) {
    const shoulder = lean([x + side * 0.2, y + 0.46, z + 0.01])
    const hand = add(hands, [side * 0.165, 0.05, 0])
    const elbow: Vec = [x + side * 0.27, (shoulder[1] + hand[1]) / 2 - 0.09, (shoulder[2] + hand[2]) / 2]
    mesh.tube([shoulder, elbow], i => 0.058 - 0.012 * i, 9, top)
    mesh.tube([elbow, hand], i => 0.044 - 0.012 * i, 9, skin)
    egg(mesh, hand, sub(hand, elbow), 0.036, 0.05, skin, 6, 8)
  }
}

export function steering(mesh: Builder, at: Vec, tilt: number, column: Vec) {
  const axis: Vec = unit([0, Math.sin(tilt), Math.cos(tilt)])
  const u: Vec = [1, 0, 0]
  const v = cross(axis, u)
  const ring = Array.from({ length: 29 }, (_, i): Vec => {
    const angle = (i / 28) * 2 * Math.PI
    return add(at, add(scale(u, Math.cos(angle) * 0.19), scale(v, Math.sin(angle) * 0.19)))
  })
  const grip = vinyl([0.02, 0.02, 0.02])
  mesh.tube(ring, () => 0.013, 7, grip)
  for (const angle of [0.25, Math.PI - 0.25, -Math.PI / 2]) {
    mesh.tube([at, add(at, add(scale(u, Math.cos(angle) * 0.19), scale(v, Math.sin(angle) * 0.19)))], () => 0.01, 5, steel)
  }
  egg(mesh, at, axis, 0.05, 0.02, grip, 6, 12)
  mesh.tube([at, column], () => 0.022, 8, grip)
}
