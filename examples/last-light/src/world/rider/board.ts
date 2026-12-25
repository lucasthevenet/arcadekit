import { add, cross, sub, unit, type Vec } from "../mesh.ts"
import { axle, deckHeight, track, wheelRadius, type Bone } from "./bones.ts"
import { bar, join, loft, skin, type Sheet } from "./form.ts"
import { Stuff } from "./clothes.ts"

export interface Piece extends Sheet {
  readonly stuff: Stuff
  readonly bone: Bone
}

/** A grid of points with smooth normals. The faces look towards rows x columns. */
function sheet(rows: readonly (readonly Vec[])[], closed = false): Sheet {
  const width = rows[0]!.length
  const at = (r: number, c: number) =>
    rows[Math.min(rows.length - 1, Math.max(0, r))]![closed ? (c + width) % width : Math.min(width - 1, Math.max(0, c))]!
  const normals = rows.flatMap((row, r) =>
    row.flatMap((_, c) => unit(cross(sub(at(r + 1, c), at(r - 1, c)), sub(at(r, c + 1), at(r, c - 1)))))
  )
  const triangles: number[] = []
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < (closed ? width : width - 1); c++) {
      const [a, b] = [r * width + c, r * width + ((c + 1) % width)]
      triangles.push(a, a + width, b, b, a + width, b + width)
    }
  }
  return {
    positions: Float32Array.from(rows.flat(2)),
    normals: Float32Array.from(normals),
    triangles: Uint32Array.from(triangles)
  }
}

const half = 0.485
const outline = (z: number) => {
  const t = Math.min(1, Math.abs(z) / half)
  return 0.121 * (1 - 0.1 * Math.max(0, t - 0.35)) * (1 - t ** 3.6) ** 0.5
}
/** The deck cups the feet: its rails stand a little higher than its middle, and its ends lift. */
const lift = (x: number, z: number) => 0.007 * (x / 0.12) ** 2 + 0.03 * Math.max(0, (Math.abs(z) - 0.36) / 0.125) ** 2

const stations = Array.from({ length: 49 }, (_, i) => half * Math.sin(((i / 48) * 2 - 1) * (Math.PI / 2)))
const slats = Array.from({ length: 11 }, (_, i) => (i / 10) * 2 - 1)

function plank(): readonly Piece[] {
  const face = (drop: number, across: readonly number[]) =>
    stations.map(z => across.map((k): Vec => [outline(z) * k, deckHeight + lift(outline(z) * k, z) - drop, z]))
  const rim = [...stations.map(z => [1, z] as const), ...[...stations].reverse().slice(1, -1).map(z => [-1, z] as const)]
  const edge = [0, 0.004, 0.009, 0.013].map((drop, i) =>
    rim.map(([k, z]): Vec => {
      const out = i === 1 || i === 2 ? 1.012 : 1
      const x = outline(z) * k
      return [x * out, deckHeight + lift(x, z) - drop, z * out]
    })
  )
  return [
    { ...sheet(face(0, slats)), stuff: Stuff.grip, bone: "deck" },
    { ...sheet(face(0.013, [...slats].reverse())), stuff: Stuff.wood, bone: "deck" },
    { ...sheet(edge, true), stuff: Stuff.wood, bone: "deck" }
  ]
}

/** A profile of [radius, x] turned around the axle. */
const turnedPart = (center: Vec, side: number, profile: readonly (readonly [number, number])[], sides: number): Sheet =>
  sheet(
    (side > 0 ? profile : [...profile].reverse()).map(([r, x]) =>
      Array.from({ length: sides }, (_, k): Vec => {
        const angle = (k / sides) * 2 * Math.PI
        return add(center, [x * side, Math.cos(angle) * r, Math.sin(angle) * r])
      })
    ),
    true
  )

function truck(end: -1 | 1): readonly Piece[] {
  const z = axle * end
  const bone = end < 0 ? "nose" : "tail"
  const hanger = join(
    0.012,
    bar([-0.075, wheelRadius, z], [0.075, wheelRadius, z], 0.0125),
    loft([0, wheelRadius, z], [0, 0.088, z - end * 0.012], [1, 0, 0], [0, 0, 1], [
      [0, 0.058, 0.058, 0.014, 0.014],
      [0.45, 0.03, 0.03, 0.013, 0.013],
      [1, 0.018, 0.018, 0.016, 0.016]
    ])
  )
  const plate = loft([0, 0.09, z], [0, 0.0985, z], [1, 0, 0], [0, 0, 1], [
    [0, 0.028, 0.028, 0.043, 0.043],
    [1, 0.028, 0.028, 0.043, 0.043]
  ], 7)
  const cast = (field: typeof hanger) =>
    skin({ field, low: [-0.095, 0.015, z - 0.055], high: [0.095, 0.108, z + 0.055], cell: 0.0045 })
  return [
    { ...cast(hanger), stuff: Stuff.metal, bone },
    { ...cast(plate), stuff: Stuff.metal, bone: "deck" },
    ...([-1, 1] as const).flatMap((side): readonly Piece[] => {
      const wheel = `wheel${(end < 0 ? 0 : 2) + (side < 0 ? 0 : 1)}` as Bone
      const center: Vec = [track * side, wheelRadius, z]
      const r = wheelRadius
      const tyre = turnedPart(center, side, [
        [0.02, -0.021], [r * 0.8, -0.026], [r * 0.93, -0.0235], [r, -0.017], [r, 0.017],
        [r * 0.93, 0.0235], [r * 0.8, 0.026], [r * 0.62, 0.0225], [0.018, 0.016]
      ], 28)
      const bearing = turnedPart(center, side, [
        [0.0185, 0.0155], [0.012, 0.0175], [0.0055, 0.0175], [0.0055, 0.026], [0.0005, 0.0265]
      ], 16)
      return [{ ...tyre, stuff: Stuff.wheel, bone: wheel }, { ...bearing, stuff: Stuff.metal, bone: wheel }]
    })
  ]
}

/** A longboard that points along -Z and stands on the road at y = 0. */
export const board = (): readonly Piece[] => [...plank(), ...truck(-1), ...truck(1)]
