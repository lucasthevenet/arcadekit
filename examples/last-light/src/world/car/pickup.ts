import { mix, smooth } from "../../road/road.ts"
import { add, builder, scale, type Vec } from "../mesh.ts"
import { curve, lay, pad, spot, type Block, type Builder, type Flat } from "./block.ts"
import { amber, bars, chrome, cloth, paint, rubber, steel, straw, taillamp, vinyl, white } from "./finish.ts"
import { noise } from "../noise.ts"
import type { Model } from "./model.ts"
import { arch, beam, bench, both, bumper, driver, handle, licence, mirror, steering, trim, wheel, wiper, type Axle } from "./parts.ts"
import { plate, type Shape } from "./shape.ts"

const half = 0.885
const plan = curve([[-2.2, 0.82], [-1.92, 0.862], [-1.4, 0.882], [0, 0.885], [1.6, 0.885], [2.28, 0.872]])
const flank = curve([[0.34, -0.05], [0.44, -0.012], [0.6, 0], [0.8, 0.004], [0.86, 0.008], [0.885, -0.004], [0.98, -0.022], [1.06, -0.045]])
const deck = curve([[-2.2, 0.955], [-1.92, 0.995], [-1.4, 1.02], [-0.7, 1.035], [0.62, 1.035]])
const sill = curve([[-2.2, 0.44], [-1.75, 0.4], [0, 0.36], [1.2, 0.38], [2.28, 0.46]])
const width = (y: number, z: number) => plan(z) + flank(y)

const front: Block = {
  low: [-half, 0.36, -2.2],
  high: [half, 1.035, 0.62],
  radius: 0.075,
  grain: 0.09,
  cuts: [[-0.5, -0.42, 0.42, 0.5], [0.6, 0.86, 0.885], [-0.74]],
  warp: ([x, y, z]) => {
    const t = (y - 0.36) / 0.675
    const a = x / half
    // The bonnet stands proud between two lower wings.
    const lid = smooth(0.84, 1, t) * smooth(-0.6, -0.9, z)
    const h = mix(sill(z), deck(z), t) + lid * 0.055 * (1 - smooth(0.4, 0.52, Math.abs(x))) + smooth(0.84, 1, t) * 0.012 * (1 - a * a)
    const nose = smooth(-1.52, -2.2, z)
    return [a * width(h, z), h, z + nose * (0.11 * a ** 4 + 0.05 * (t - 0.55) ** 2 * 4 - 0.03)]
  }
}

const bed: Block = {
  low: [-half, 0.4, 0.65],
  high: [half, 1.02, 2.28],
  radius: 0.03,
  grain: 0.1,
  cuts: [[-0.8, 0.8], [0.6, 0.86, 0.885], [0.71, 2.225]],
  warp: ([x, y, z]) => {
    const h = mix(sill(z), 1.03, (y - 0.4) / 0.62)
    return [(x / half) * width(h, z), h, z]
  }
}

const cab: Block = {
  low: [-0.785, 0.99, -0.72],
  high: [0.785, 1.63, 0.61],
  radius: 0.075,
  grain: 0.12,
  warp: ([x, y, z]) => {
    const t = (y - 0.99) / 0.64
    const a = x / 0.785
    const c = (z + 0.72) / 1.33
    const ahead = mix(-0.72, -0.3, t) - 0.03 * Math.sin(Math.PI * t) - 0.1 * (1 - a * a)
    const behind = mix(0.61, 0.5, t) + 0.035 * (1 - a * a)
    const wide = mix(0.785, 0.675, t) + 0.022 * Math.sin(Math.PI * t)
    return [a * wide, y + t * t * 0.035 * (1 - a * a), mix(ahead, behind, c)]
  }
}

const axles: readonly [Axle, Axle] = [{ z: -1.42, y: 0.35, opening: 0.41 }, { z: 1.32, y: 0.35, opening: 0.41 }]

const shapes: readonly Shape[] = [
  { on: "side", style: "tone", corners: plate(-0.8, 1.052, 0.64, 1.9) },
  { on: "front", style: "tone", corners: plate(-1, 1.06, 1, 1.9) },
  { on: "back", style: "tone", corners: plate(-1, 1.06, 1, 1.9) },
  { on: "top", style: "tone", corners: plate(-1, -0.56, 1, 0.63) },
  { on: "side", style: "seam", corners: plate(-0.7, 0.43, 0.42, 1.575), round: 0.05 },
  { on: "side", style: "strip", corners: plate(-3, 0.862, 3, 0.884) },
  { on: "side", style: "seam", corners: plate(0.86, 0.68, 1.0, 0.82), round: 0.03, trim: 0.002 },
  { on: "side", style: "window", corners: [[-0.6, 1.085], [0.36, 1.085], [0.36, 1.53], [-0.27, 1.53]], round: 0.045, trim: 0.012 },
  { on: "front", style: "window", corners: [[-0.71, 1.07], [0.71, 1.07], [0.62, 1.555], [-0.62, 1.555]], round: 0.07, trim: 0.015 },
  { on: "front", style: "recess", corners: plate(-0.8, 0.665, 0.8, 0.9), round: 0.09, trim: 0.018 },
  { on: "back", style: "window", corners: plate(-0.52, 1.13, 0.52, 1.5), round: 0.06, trim: 0.012 },
  { on: "back", style: "seam", corners: plate(-0.66, 0.47, 0.66, 1.1), round: 0.01, trim: 0.004 },
  { on: "back", style: "strip", corners: plate(-0.6, 0.6, 0.6, 0.618) },
  { on: "back", style: "strip", corners: plate(-0.6, 0.88, 0.6, 0.898) },
  { on: "top", style: "seam", corners: [[-0.6, -2.4], [0.6, -2.4], [0.68, -0.88], [-0.68, -0.88]], round: 0.02 }
]

export function pickup(): Model {
  const mesh = builder()
  const radius = 0.34
  lay(mesh, front, paint, { keep: ([x, , z], face) => face !== "top" || z < -0.74 || Math.abs(x) > 0.74 })
  lay(mesh, bed, paint, {
    keep: ([x, , z], face) => face !== "top" || Math.abs(x) > 0.8 || z < 0.71 || z > 2.225
  })
  lay(mesh, cab, paint, { only: ["left", "right", "front", "back", "top"] })
  const boards = vinyl([0.055, 0.04, 0.03])
  lay(mesh, { low: [-0.8, 0.62, 0.71], high: [0.8, 1.022, 2.225], radius: 0.01, grain: 0.3 }, boards, {
    only: ["left", "right", "front", "back", "bottom"], hollow: true
  })
  for (const axle of axles) arch(mesh, width, axle, sill, paint)
  // The wheels reach into the load bed under two humps.
  for (const side of both) lay(mesh, { low: [side * 0.71 - 0.1, 0.6, 0.92], high: [side * 0.71 + 0.1, 0.8, 1.72], radius: 0.07 }, boards)

  const lamps = both.map(side => beam(mesh, front, [side * 0.665, 0.785], 0.09))
  for (let i = 0; i < 4; i++) {
    const y = 0.708 + i * 0.05
    trim(mesh, front, "front", Array.from({ length: 11 }, (_, k): Flat => [(k / 5 - 1) * 0.54, y]), 0.0105, -0.002, bars)
  }
  for (const x of [-0.36, -0.18, 0, 0.18, 0.36]) trim(mesh, front, "front", [[x, 0.68], [x, 0.885]], 0.006, -0.012, steel)

  bumper(mesh, "front", 0.54, 0.9, -2.34, 0.36)
  bumper(mesh, "back", 0.56, 0.89, 2.39, 0.16, white)
  licence(mesh, [0.42, 0.545, -2.375], [0, 0, -1])
  licence(mesh, [0, 0.565, 2.432], [0, 0, 1])
  for (const side of both) {
    const flat = (a: number, b: number, c: number, d: number): [number, number, number, number] =>
      side > 0 ? [a, b, c, d] : [-c, b, -a, d]
    pad(mesh, front, "front", flat(0.56, 0.585, 0.74, 0.63), 0.02, 0.012, amber)
    pad(mesh, bed, "back", flat(0.715, 0.66, 0.835, 0.94), 0.014, 0.006, chrome)
    pad(mesh, bed, "back", flat(0.727, 0.76, 0.823, 0.928), 0.032, 0.014, taillamp)
    pad(mesh, bed, "back", flat(0.727, 0.672, 0.823, 0.745), 0.028, 0.012, white)
    const face = side > 0 ? "right" : "left"
    handle(mesh, front, face, [0.32, 0.95])
    mirror(mesh, spot(cab, face, [-0.5, 1.06]).p, side, chrome, true)
    const gutter: readonly Flat[] = [
      [-0.56, 1.13], [-0.36, 1.42], [-0.25, 1.545], [-0.12, 1.6], [0.2, 1.605], [0.46, 1.6], [0.5, 1.55]
    ]
    trim(mesh, cab, face, gutter, 0.009, 0.004, white)
    trim(mesh, cab, face, [[-0.24, 1.09], [-0.24, 1.5]], 0.008, 0)
  }
  for (const x of [-0.42, 0, 0.42]) pad(mesh, cab, "top", [x - 0.04, -0.3, x + 0.04, -0.25], 0.03, 0.012, amber)
  wiper(mesh, cab, [-0.04, 1.06], [-0.58, 1.11])
  wiper(mesh, cab, [0.5, 1.06], [-0.02, 1.11])

  load(mesh)
  cabin(mesh)

  const glass = builder()
  lay(glass, cab, paint, { only: ["left", "right", "front", "back"], lift: -0.006 })
  const round = builder()
  wheel(round, { radius, width: 0.2, rim: white, cap: 0.095, slots: 8 })
  return {
    body: mesh.build(), glass: glass.build(), wheel: round.build(), shapes, axles, track: 0.745, radius,
    wipers: [-0.04, 0.5, 1.06, 0.5],
    tone: [0.46, 0.42, 0.34],
    lamps: lamps.filter(({ at }) => at[0] > 0),
    tails: [[0.775, 0.84, 2.31]]
  }
}

/** Two bales of hay, a spare wheel and a box of tools. */
function load(mesh: Builder) {
  const twine = cloth([0.12, 0.09, 0.05])
  const rough = ([x, y, z]: Vec): Vec => [
    x + 0.007 * noise(z * 17, y * 19, x * 3), y + 0.009 * noise(x * 15, z * 17, 4), z + 0.009 * noise(y * 19, x * 15, 9)
  ]
  for (const [x, y, z] of [[-0.24, 0.63, 1.06], [0.02, 1.0, 1.1]] as const) {
    lay(mesh, { low: [x - 0.48, y, z - 0.22], high: [x + 0.48, y + 0.36, z + 0.22], radius: 0.022, grain: 0.05, warp: rough }, straw)
    for (const k of [x - 0.24, x + 0.24]) {
      lay(mesh, { low: [k - 0.008, y - 0.004, z - 0.226], high: [k + 0.008, y + 0.368, z + 0.226], radius: 0.03 }, twine)
    }
  }
  const spare = builder()
  wheel(spare, { radius: 0.33, width: 0.18, rim: white, cap: 0.09, slots: 8 })
  mesh.place(spare.build(), [0.28, 0.72, 1.86])
  lay(mesh, { low: [-0.66, 0.63, 1.62], high: [-0.2, 0.86, 1.86], radius: 0.015 }, vinyl([0.2, 0.02, 0.012]))
  mesh.tube([[-0.52, 0.86, 1.74], [-0.5, 0.9, 1.74], [-0.36, 0.9, 1.74], [-0.34, 0.86, 1.74]], () => 0.009, 6, steel)
}

function cabin(mesh: Builder) {
  const dark = vinyl([0.03, 0.026, 0.022])
  mesh.box([0, 0.46, -0.05], [1.5, 0.03, 1.3], dark)
  lay(mesh, { low: [-0.74, 0.72, -0.86], high: [0.74, 1.045, -0.46], radius: 0.035, grain: 0.2 }, dark)
  for (const side of both) {
    lay(mesh, { low: [side * 0.79 - 0.04, 0.46, -0.6], high: [side * 0.79 + 0.02, 1.025, 0.58], radius: 0.02, grain: 0.4 }, dark)
  }
  bench(mesh, [0, 0.65, 0.34], 0.68, [0.09, 0.05, 0.03], 0.5)
  const hands: Vec = [-0.36, 1.02, -0.22]
  steering(mesh, hands, 0.65, add(hands, scale([0, 0.6, 0.8], -0.4)))
  driver(mesh, [-0.36, 0.69, 0.18], hands, [0.28, 0.07, 0.05], [0.3, 0.22, 0.12])
  lay(mesh, { low: [-0.12, 1.47, -0.33], high: [0.12, 1.525, -0.305], radius: 0.01 }, rubber)
}
