import { mix, smooth } from "../../road/road.ts"
import { add, builder, scale, type Vec } from "../mesh.ts"
import { curve, lay, pad, spot, type Block, type Builder, type Flat } from "./block.ts"
import { amber, bars, chrome, cloth, paint, rubber, taillamp, vinyl, white } from "./finish.ts"
import type { Model } from "./model.ts"
import { arch, beam, bench, both, bumper, driver, handle, licence, mirror, steering, trim, wheel, wiper, type Axle } from "./parts.ts"
import { plate, type Shape } from "./shape.ts"

const half = 0.865
const plan = curve([[-2.18, 0.8], [-1.85, 0.85], [-1.2, 0.865], [1.6, 0.865], [2.2, 0.85]])
const flank = curve([[0.3, -0.055], [0.4, -0.018], [0.6, 0], [0.9, 0.002], [0.985, 0.004], [1.01, -0.006], [1.1, -0.018]])
const sill = curve([[-2.18, 0.38], [-1.8, 0.33], [0, 0.3], [1.3, 0.31], [2.2, 0.4]])
const width = (y: number, z: number) => plan(z) + flank(y)

const lower: Block = {
  low: [-half, 0.3, -2.18],
  high: [half, 1.08, 2.2],
  radius: 0.1,
  grain: 0.1,
  cuts: [[], [0.6, 0.98, 1.01], [-1.8]],
  warp: ([x, y, z]) => {
    const t = (y - 0.3) / 0.78
    const a = x / half
    const h = mix(sill(z), 1.08, t) + smooth(0.8, 1, t) * 0.025 * (1 - a * a)
    const nose = smooth(-1.5, -2.18, z)
    const tail = smooth(1.7, 2.2, z)
    return [a * width(h, z), h, z + nose * (0.13 * a * a * a * a + 0.12 * smooth(0.45, 1, t) - 0.02) - tail * 0.05 * a ** 4]
  }
}

const upper: Block = {
  low: [-0.845, 0.98, -1.86],
  high: [0.845, 1.93, 2.18],
  radius: 0.11,
  grain: 0.13,
  warp: ([x, y, z]) => {
    const t = (y - 0.98) / 0.95
    const a = x / 0.845
    const c = (z + 1.86) / 4.04
    const front = mix(-1.93, -1.42, t) - 0.03 * Math.sin(Math.PI * t) - 0.12 * (1 - a * a)
    const back = mix(2.18, 2.08, t) + 0.03 * (1 - a * a)
    const wide = mix(0.845, 0.735, t) + 0.03 * Math.sin(Math.PI * t)
    return [a * wide, y + t * t * (0.05 * (1 - a * a) + 0.012 * Math.sin(Math.PI * c)), mix(front, back, c)]
  }
}

const axles: readonly [Axle, Axle] = [{ z: -1.3, y: 0.31, opening: 0.375 }, { z: 1.28, y: 0.3, opening: 0.375 }]

const shapes: readonly Shape[] = [
  { on: "side", style: "tone", corners: plate(-3, 1.0, 3, 2.2) },
  { on: "front", style: "tone", corners: plate(-1, 1.0, 1, 2.2) },
  { on: "back", style: "tone", corners: plate(-1, 1.0, 1, 2.2) },
  { on: "top", style: "tone", corners: plate(-1, -3, 1, 3) },
  { on: "side", style: "seam", corners: [[-1.72, 0.4], [-0.72, 0.4], [-0.72, 1.76], [-1.36, 1.76]], round: 0.06 },
  { on: "side", style: "seam", corners: plate(-0.62, 0.38, 0.6, 1.79), round: 0.06 },
  { on: "side", style: "strip", corners: plate(-3, 0.988, 3, 1.008) },
  { on: "side", style: "recess", corners: plate(0.62, 0.925, 1.95, 0.942), round: 0.004, trim: 0 },
  { on: "side", style: "hatch", corners: [[-1.61, 1.15], [-0.83, 1.15], [-0.83, 1.67], [-1.38, 1.67]], round: 0.07, trim: 0.02 },
  { on: "side", style: "hatch", corners: plate(-0.5, 1.15, 0.48, 1.67), round: 0.09, trim: 0.02 },
  { on: "side", style: "hatch", corners: plate(0.74, 1.15, 1.9, 1.67), round: 0.09, trim: 0.02 },
  { on: "front", style: "hatch", corners: [[-0.75, 1.13], [0.75, 1.13], [0.66, 1.7], [-0.66, 1.7]], round: 0.1, trim: 0.024 },
  { on: "front", style: "recess", corners: plate(-0.44, 0.71, 0.44, 0.88), round: 0.05, trim: 0.014 },
  { on: "back", style: "hatch", corners: plate(-0.6, 1.17, -0.07, 1.64), round: 0.07, trim: 0.018 },
  { on: "back", style: "hatch", corners: plate(0.07, 1.17, 0.6, 1.64), round: 0.07, trim: 0.018 },
  { on: "back", style: "seam", corners: plate(-0.68, 0.5, 0, 1.77), round: 0.03 },
  { on: "back", style: "seam", corners: plate(0, 0.5, 0.68, 1.77), round: 0.03 }
]

export function van(): Model {
  const mesh = builder()
  const radius = 0.32
  lay(mesh, lower, paint, {
    keep: ([x, , z], face) => face !== "top" || z < -1.8 || Math.abs(x) > 0.78
  })
  lay(mesh, upper, paint, { only: ["left", "right", "front", "back", "top"] })
  for (const axle of axles) arch(mesh, width, axle, sill, paint)

  const lamps = both.map(side => beam(mesh, lower, [side * 0.625, 0.795], 0.088))
  for (let i = 0; i < 5; i++) {
    const y = 0.735 + i * 0.03
    trim(mesh, lower, "front", Array.from({ length: 11 }, (_, k): Flat => [(k / 5 - 1) * 0.42, y]), 0.006, -0.004, bars)
  }
  bumper(mesh, "front", 0.47, 0.875, -2.36, 0.3, white)
  bumper(mesh, "back", 0.48, 0.875, 2.36, 0.22, white)
  licence(mesh, [0, 0.475, -2.398], [0, 0, -1])
  licence(mesh, add(spot(lower, "back", [-0.34, 0.74]).p, [0, 0, 0.012]), [0, 0, 1])
  for (const side of both) {
    const flat = (a: number, b: number, c: number, d: number): [number, number, number, number] =>
      side > 0 ? [a, b, c, d] : [-c, b, -a, d]
    pad(mesh, lower, "front", flat(0.565, 0.925, 0.685, 0.965), 0.02, 0.014, amber)
    pad(mesh, lower, "back", flat(0.735, 0.62, 0.81, 0.92), 0.012, 0.005, chrome)
    pad(mesh, lower, "back", flat(0.743, 0.71, 0.802, 0.91), 0.03, 0.014, taillamp)
    pad(mesh, lower, "back", flat(0.743, 0.63, 0.802, 0.695), 0.026, 0.012, white)
    const face = side > 0 ? "right" : "left"
    handle(mesh, lower, face, [-0.8, 0.9])
    mirror(mesh, spot(upper, face, [-1.5, 1.14]).p, side, white, true)
    trim(mesh, upper, face, [[-1.34, 1.79], [-1.24, 1.822], [-1.1, 1.835], [0, 1.84], [1.6, 1.835], [2.02, 1.82]], 0.011, 0.006, white)
    trim(mesh, upper, face, [[-1.3, 1.155], [-1.3, 1.66]], 0.008, 0, rubber)
  }
  handle(mesh, lower, "right", [-0.45, 0.9])
  wiper(mesh, upper, [-0.06, 1.12], [-0.62, 1.17])
  wiper(mesh, upper, [0.52, 1.12], [-0.03, 1.17])
  // A hatch in the roof lets the heat out.
  const roof = spot(upper, "top", [0, 0.3]).p[1]
  lay(mesh, { low: [-0.3, roof - 0.012, 0], high: [0.3, roof + 0.055, 0.62], radius: 0.03 }, white)

  cabin(mesh)
  const glass = builder()
  lay(glass, upper, paint, { only: ["left", "right", "front", "back"], lift: -0.008 })
  const round = builder()
  wheel(round, { radius, width: 0.18, rim: white, cap: 0.11, slots: 0 })
  return {
    body: mesh.build(), glass: glass.build(), wheel: round.build(), shapes, axles, track: 0.72, radius,
    wipers: [-0.06, 0.52, 1.12, 0.54],
    tone: [0.52, 0.49, 0.41],
    lamps: lamps.filter(({ at }) => at[0] > 0),
    tails: [[0.77, 0.81, 2.22]]
  }
}

function cabin(mesh: Builder) {
  const dark = vinyl([0.035, 0.03, 0.026])
  const seat: Vec = [0.06, 0.055, 0.04]
  mesh.box([0, 0.5, 0.2], [1.6, 0.03, 3.8], dark)
  lay(mesh, { low: [-0.74, 0.7, -1.88], high: [0.74, 1.065, -1.58], radius: 0.05, grain: 0.2 }, dark)
  for (const side of both) {
    lay(mesh, { low: [side * 0.79 - 0.03, 0.7, -1.7], high: [side * 0.79 + 0.02, 1.09, 2.1], radius: 0.015, grain: 0.5 }, dark)
    // Curtains, drawn half way.
    for (const [a, b] of [[-0.52, -0.3], [0.68, 0.98], [1.6, 1.95]] as const) {
      const folds = Math.round((b - a) * 70)
      const row = (y: number) =>
        Array.from({ length: folds + 1 }, (_, i): Vec => [side * (0.76 - (y - 1.1) * 0.09 + (i % 2) * 0.026), y, a + ((b - a) * i) / folds])
      const weave = [cloth([0.3, 0.2, 0.1]), cloth([0.13, 0.08, 0.035])] as const
      mesh.sheet([row(1.08), row(1.7)], (_, column) => weave[column % 2]!, { flip: side > 0 })
    }
  }
  bench(mesh, [-0.38, 0.78, -0.86], 0.27, seat, 0.55)
  bench(mesh, [0.38, 0.78, -0.86], 0.27, seat, 0.55)
  bench(mesh, [0, 0.8, 1.2], 0.7, seat, 0.45)
  const hands: Vec = [-0.38, 1.1, -1.36]
  steering(mesh, hands, 0.95, add(hands, scale([0, 0.8, 0.55], -0.4)))
  driver(mesh, [-0.38, 0.82, -1], hands, [0.36, 0.3, 0.2], null)
  lay(mesh, { low: [-0.12, 1.6, -1.6], high: [0.12, 1.655, -1.575], radius: 0.01 }, rubber)
}
