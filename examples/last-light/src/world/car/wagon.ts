import { mix, smooth } from "../../road/road.ts"
import { add, builder, scale, type Vec } from "../mesh.ts"
import { curve, lay, pad, spin, spot, type Block, type Flat } from "./block.ts"
import { amber, bars, chrome, cloth, paint, rubber, steel, taillamp, vinyl, white } from "./finish.ts"
import type { Model } from "./model.ts"
import { arch, beam, bench, both, bumper, driver, handle, licence, mirror, steering, trim, wheel, wiper, type Axle } from "./parts.ts"
import { plate, type Shape } from "./shape.ts"

const half = 0.888
const plan = curve([[-2.23, 0.83], [-2, 0.862], [-1.45, 0.882], [0, 0.888], [1.45, 0.88], [2, 0.858], [2.26, 0.835]])
const flank = curve([[0.24, -0.06], [0.33, -0.024], [0.52, 0], [0.7, 0.003], [0.722, 0], [0.748, -0.013], [0.86, -0.024], [0.95, -0.04]])
const deck = curve([[-2.23, 0.835], [-2.05, 0.87], [-1.55, 0.9], [-0.85, 0.928], [0, 0.93], [1.3, 0.932], [2.26, 0.95]])
const sill = curve([[-2.23, 0.36], [-1.85, 0.3], [-1.4, 0.26], [0, 0.25], [1.25, 0.26], [1.7, 0.32], [2.26, 0.4]])
const width = (y: number, z: number) => plan(z) + flank(y)

const lower: Block = {
  low: [-half, 0.25, -2.23],
  high: [half, 0.93, 2.26],
  radius: 0.052,
  grain: 0.09,
  cuts: [[-0.46, -0.4, 0.4, 0.46], [0.5, 0.68, 0.715, 0.745], [-0.8, 2.05]],
  warp: ([x, y, z]) => {
    const t = (y - 0.25) / 0.68
    const a = x / half
    const lid = smooth(0.8, 1, t)
    const rise = lid * (0.022 * (1 - a * a) + 0.014 * (1 - smooth(0.4, 0.46, Math.abs(x))) * smooth(-0.8, -1, z))
    const h = mix(sill(z), deck(z), t) + rise
    const nose = smooth(-1.6, -2.23, z)
    const tail = smooth(1.7, 2.26, z)
    return [a * width(h, z), h, z + nose * (0.1 * a ** 4 - 0.05 * (t - 0.5)) - tail * (0.07 * a ** 4 + 0.05 * (t - 0.4))]
  }
}

const upper: Block = {
  low: [-0.8, 0.9, -0.8],
  high: [0.8, 1.41, 2.16],
  radius: 0.05,
  grain: 0.12,
  cuts: [[], [], []],
  warp: ([x, y, z]) => {
    const t = (y - 0.9) / 0.51
    const a = x / 0.8
    const c = (z + 0.8) / 2.96
    const front = mix(-0.8, -0.24, t) - 0.03 * Math.sin(Math.PI * t) - 0.11 * (1 - a * a)
    const back = mix(2.16, 1.84, t) + 0.03 * Math.sin(Math.PI * t) + 0.05 * (1 - a * a)
    const wide = mix(0.8, 0.652, t) + 0.02 * Math.sin(Math.PI * t) - 0.03 * c * c
    return [a * wide, y + t * t * (0.032 * (1 - a * a) + 0.018 * Math.sin(Math.PI * c)), mix(front, back, c)]
  }
}

const axles: readonly [Axle, Axle] = [{ z: -1.4, y: 0.31, opening: 0.375 }, { z: 1.27, y: 0.295, opening: 0.375 }]

const shapes: readonly Shape[] = [
  { on: "side", style: "wood", corners: plate(-1.97, 0.43, 2.04, 0.83), round: 0.03, trim: 0.011 },
  { on: "side", style: "seam", corners: plate(-0.7, 0.32, 0.31, 1.375), round: 0.035 },
  { on: "side", style: "seam", corners: plate(0.31, 0.32, 1.12, 1.375), round: 0.035 },
  { on: "side", style: "seam", corners: plate(1.52, 0.6, 1.67, 0.75), round: 0.02, trim: 0.002 },
  { on: "side", style: "strip", corners: plate(-2.6, 0.312, 2.6, 0.345) },
  { on: "side", style: "window", corners: [[-0.63, 0.965], [0.265, 0.965], [0.265, 1.34], [-0.21, 1.34]], round: 0.022, trim: 0.013 },
  { on: "side", style: "window", corners: plate(0.355, 0.965, 1.075, 1.34), round: 0.022, trim: 0.013 },
  { on: "side", style: "window", corners: [[1.17, 0.965], [1.94, 0.965], [1.77, 1.34], [1.17, 1.34]], round: 0.03, trim: 0.013 },
  { on: "front", style: "window", corners: [[-0.715, 0.955], [0.715, 0.955], [0.6, 1.355], [-0.6, 1.355]], round: 0.05, trim: 0.018 },
  { on: "front", style: "recess", corners: plate(-0.79, 0.565, 0.79, 0.772), round: 0.02, trim: 0.014 },
  { on: "back", style: "seam", corners: [[-0.655, 0.52], [0.655, 0.52], [0.6, 1.385], [-0.6, 1.385]], round: 0.04 },
  { on: "back", style: "window", corners: [[-0.6, 0.99], [0.6, 0.99], [0.54, 1.33], [-0.54, 1.33]], round: 0.05, trim: 0.013 },
  { on: "back", style: "strip", corners: plate(-0.64, 0.885, 0.64, 0.912) },
  { on: "top", style: "seam", corners: [[-0.72, -2.1], [0.72, -2.1], [0.735, -0.94], [-0.735, -0.94]], round: 0.05 },
  { on: "top", style: "recess", corners: plate(-0.56, -0.925, 0.56, -0.885), round: 0.01, trim: 0 }
]

export function wagon(): Model {
  const mesh = builder()
  const radius = 0.322
  lay(mesh, lower, paint, {
    // The deck stops at the windows, or the seats would look out from under a lid.
    keep: ([x, , z], face) => face !== "top" || z < -0.8 || z > 2.05 || Math.abs(x) > 0.75
  })
  lay(mesh, upper, paint, { only: ["left", "right", "front", "back", "top"] })
  for (const axle of axles) arch(mesh, width, axle, sill, paint)

  const lamps = [0.715, 0.545].flatMap(x => [beam(mesh, lower, [x, 0.668], 0.069), beam(mesh, lower, [-x, 0.668], 0.069)])
  for (let i = 0; i < 9; i++) {
    const y = 0.59 + i * 0.0195
    trim(mesh, lower, "front", Array.from({ length: 11 }, (_, k): Flat => [(k / 5 - 1) * 0.43, y]), 0.0052, 0.004, bars)
  }
  for (const x of [-0.445, 0, 0.445]) trim(mesh, lower, "front", [[x, 0.575], [x, 0.765]], 0.009, 0.002)

  bumper(mesh, "front", 0.47, 0.905, -2.36, 0.42)
  bumper(mesh, "back", 0.5, 0.9, 2.38, 0.34)
  licence(mesh, [0, 0.475, -2.401], [0, 0, -1])
  licence(mesh, add(spot(lower, "back", [0, 0.67]).p, [0, 0, 0.02]), spot(lower, "back", [0, 0.67]).n)
  for (const side of both) {
    const flat = (a: number, b: number, c: number, d: number): [number, number, number, number] =>
      side > 0 ? [a, b, c, d] : [-c, b, -a, d]
    pad(mesh, lower, "front", flat(0.5, 0.39, 0.68, 0.425), 0.02, 0.008, amber)
    pad(mesh, lower, "back", flat(0.69, 0.585, 0.812, 0.86), 0.018, 0.008, chrome)
    pad(mesh, lower, "back", flat(0.7, 0.685, 0.802, 0.85), 0.034, 0.012, taillamp)
    pad(mesh, lower, "back", flat(0.7, 0.597, 0.802, 0.67), 0.03, 0.01, white)
    const face = side > 0 ? "right" : "left"
    handle(mesh, lower, face, [0.2, 0.86])
    handle(mesh, lower, face, [1.02, 0.86])
    pad(mesh, lower, face, [-1.9, 0.6, -1.82, 0.64], 0.016, 0.006, amber)
    mirror(mesh, spot(upper, face, [-0.5, 0.955]).p, side, chrome)
    // Gutters, and the bar that parts the small front window.
    const gutter: readonly Flat[] = [
      [-0.72, 0.94], [-0.52, 1.13], [-0.31, 1.32], [-0.2, 1.374], [0.3, 1.383], [1, 1.383], [1.71, 1.378], [1.86, 1.33]
    ]
    trim(mesh, upper, face, gutter, 0.0075, 0.004)
    trim(mesh, upper, face, [[-0.3, 0.965], [-0.3, 1.25]], 0.008, 0)
  }
  wiper(mesh, upper, [-0.02, 0.945], [-0.56, 0.985])
  wiper(mesh, upper, [0.5, 0.945], [0.0, 0.985])
  mesh.tube([[0.74, 0.92, -1.05], [0.75, 1.32, -0.96], [0.755, 1.62, -0.88]], i => 0.004 - i * 0.001, 5, steel)

  rack(mesh)
  cabin(mesh)

  const glass = builder()
  lay(glass, upper, paint, { only: ["left", "right", "front", "back"], lift: -0.006 })
  const round = builder()
  wheel(round, { radius, width: 0.19, rim: steel, cap: 0.105, slots: 10, band: true })
  return {
    body: mesh.build(), glass: glass.build(), wheel: round.build(), shapes, axles, track: 0.735, radius,
    wipers: [-0.02, 0.5, 0.945, 0.5],
    tone: [0.125, 0.066, 0.034],
    lamps: lamps.filter(({ at }) => at[0] > 0),
    tails: [[0.75, 0.77, 2.27]]
  }
}

/** Rails, slats and what a family of surfers would tie to them. */
function rack(mesh: ReturnType<typeof builder>) {
  const roof = (x: number, z: number) => spot(upper, "top", [x, z]).p[1]
  const rows = [0.36, 0.8, 1.24, 1.68]
  const level = roof(0, 1.1) + 0.055
  for (const x of [-0.5, 0.5]) {
    const rail: Vec[] = [[x, roof(x, 0.24), 0.24], [x, level, 0.3], [x, level, 1], [x, level, 1.73], [x, roof(x, 1.78), 1.78]]
    mesh.tube(rail, () => 0.012, 8, chrome)
    for (const z of rows) mesh.box([x, (level + roof(x, z)) / 2, z], [0.03, level - roof(x, z), 0.05], chrome)
  }
  for (const z of rows) mesh.tube([[-0.5, level, z], [0, level + 0.006, z], [0.5, level, z]], () => 0.01, 7, chrome)
  for (const x of [-0.3, -0.1, 0.1, 0.3]) mesh.box([x, roof(x, 1) + 0.012, 1], [0.03, 0.014, 1.4], steel)

  const leather = vinyl([0.17, 0.075, 0.032])
  const strap = vinyl([0.05, 0.026, 0.014])
  const base = level + 0.012
  lay(mesh, { low: [-0.42, base, 0.4], high: [0.3, base + 0.2, 0.9], radius: 0.035, grain: 0.3 }, leather)
  for (const x of [-0.26, 0.14]) {
    lay(mesh, { low: [x - 0.02, base - 0.004, 0.392], high: [x + 0.02, base + 0.206, 0.908], radius: 0.036, grain: 0.3 }, strap)
  }
  const grip = base + 0.11
  mesh.tube([[-0.12, grip - 0.01, 0.4], [-0.1, grip, 0.365], [-0.02, grip, 0.365], [0, grip - 0.01, 0.4]], () => 0.009, 6, strap)
  const blanket = cloth([0.34, 0.06, 0.035])
  const roll: Flat[] = [[0.02, -0.42], [0.09, -0.42], [0.115, -0.4], [0.118, 0], [0.115, 0.4], [0.09, 0.42], [0.02, 0.42]]
  const striped = (row: number, column: number) => (row > 1 && row < 5 && column % 5 === 0 ? cloth([0.55, 0.45, 0.28]) : blanket)
  spin(mesh, [-0.02, base + 0.115, 1.09], [1, 0, 0], roll, 20, striped)
  const crate = cloth([0.21, 0.145, 0.08])
  for (let i = 0; i < 3; i++) {
    for (const z of [1.28, 1.64]) mesh.box([-0.05, base + 0.04 + i * 0.085, z], [0.6, 0.07, 0.014], crate)
    for (const x of [-0.35, 0.25]) mesh.box([x, base + 0.04 + i * 0.085, 1.46], [0.014, 0.07, 0.36], crate)
  }
}

function cabin(mesh: ReturnType<typeof builder>) {
  const seat: Vec = [0.075, 0.038, 0.024]
  const trimming = vinyl([0.045, 0.028, 0.02])
  mesh.box([0, 0.33, 0.4], [1.5, 0.03, 2.4], trimming)
  mesh.box([0, 0.56, 1.66], [1.36, 0.03, 0.95], trimming)
  const dash: Block = {
    low: [-0.74, 0.62, -0.95],
    high: [0.74, 0.945, -0.52],
    radius: 0.04,
    grain: 0.2,
    warp: ([x, y, z]) => [x, y + (z + 0.52) * 0.08, z - (y - 0.945) * 0.35]
  }
  lay(mesh, dash, vinyl([0.022, 0.018, 0.015]))
  for (const side of both) {
    const card = (bottom: number, start: number, end: number) =>
      lay(mesh, { low: [side * 0.8 - 0.04, bottom, start], high: [side * 0.8 + 0.02, 0.92, end], radius: 0.02, grain: 0.4 }, trimming)
    card(0.34, -0.62, 0.87)
    card(0.69, 0.87, 1.98)
  }
  bench(mesh, [0, 0.45, 0.18], 0.66, seat)
  bench(mesh, [0, 0.52, 1.13], 0.64, seat, 0.42)
  const hands: Vec = [-0.36, 0.89, -0.34]
  steering(mesh, hands, 0.55, add(hands, scale([0, 0.55, 0.85], -0.42)))
  // In front of the pillar between the doors, or nobody sees her from the side.
  driver(mesh, [-0.36, 0.48, 0.03], hands, [0.42, 0.37, 0.29], null)
  lay(mesh, { low: [-0.13, 1.285, -0.3], high: [0.13, 1.34, -0.275], radius: 0.01 }, rubber)
}
