import type { Ground } from "../road/ground.ts"
import { crests, wave, waves } from "../road/relief.ts"
import { smooth } from "../road/road.ts"
import type { Vec } from "./mesh.ts"
import { weave, type Shape } from "./terrain.ts"

/** Rocks the sea has cut off from the land: how far out from the shore, at which latitude, and how large. */
const towers = [
  { z: -330, out: 95, radius: 13, height: 30 }, { z: -352, out: 128, radius: 7, height: 13 },
  { z: -548, out: 70, radius: 10, height: 34 }, { z: -575, out: 96, radius: 15, height: 22 },
  { z: -705, out: 118, radius: 9, height: 17 }, { z: -905, out: 84, radius: 11, height: 31 },
  { z: -930, out: 60, radius: 6, height: 12 }, { z: -1120, out: 150, radius: 17, height: 38 },
  { z: -1160, out: 118, radius: 8, height: 16 }, { z: -1420, out: 190, radius: 21, height: 44 },
  { z: -1475, out: 140, radius: 11, height: 20 }, { z: -2010, out: 120, radius: 26, height: 52 },
  { z: -2080, out: 210, radius: 15, height: 24 }
] as const
/** A headland that lost its middle. `turn` is the way the gate looks. */
const gates = [
  { z: -760, out: 150, turn: 0.5, span: 21, height: 25, thick: 8.5 },
  { z: -1890, out: 210, turn: -0.3, span: 34, height: 40, thick: 13 }
] as const

export interface Footprint {
  readonly x: number
  readonly z: number
  readonly radius: number
}

/** Where the rocks stand, for the foam around them. */
export function footprints(ground: Ground): readonly Footprint[] {
  const legs = gates.flatMap(gate => {
    const [x, z] = place(ground, gate.z, gate.out)
    return [-1, 1].map(side => ({
      x: x + Math.cos(gate.turn) * gate.span * side,
      z: z + Math.sin(gate.turn) * gate.span * side,
      radius: gate.thick * 1.25
    }))
  })
  return [...towers.map(({ z, out, radius }) => ({ x: place(ground, z, out)[0], z, radius: radius * 1.15 })), ...legs]
}

/** The point `out` metres from the shore straight west of it. */
function place(ground: Ground, z: number, out: number): readonly [number, number] {
  let x = -4000
  for (let step = 512; step >= 1; step /= 2) while (ground.shore(x + step, z) < -out) x += step
  return [x, z]
}

export function stacks(ground: Ground): Shape {
  const { point, triangle, cut, build } = weave()

  /** A closed tube of stone along a path. `across` names two directions at right angles to the path. */
  function rock(
    path: readonly Vec[],
    sides: number,
    radius: (t: number) => number,
    across: (t: number) => readonly [Vec, Vec]
  ) {
    cut()
    const rings = path.map((p, i) => {
      const t = i / (path.length - 1)
      const [a, b] = across(t)
      const r0 = radius(t)
      return Array.from({ length: sides }, (_, k) => {
        const angle = (k / sides) * 2 * Math.PI
        const [c, s] = [Math.cos(angle), Math.sin(angle)]
        const way = [0, 1, 2].map(n => a[n]! * c + b[n]! * s)
        const q = p.map((n, k) => n + way[k]! * r0)
        // The noise is read at the place in the world, so the stone has no seam where the ring closes. Blocks break off
        // between upright joints and level beds, and leave shoulders behind.
        const joints = crests(q[0]! * 0.055 + q[1]! * 0.012, q[2]! * 0.055 - q[1]! * 0.01, 4) - 0.5
        const bed = q[1]! * 0.17 + waves(q[0]! * 0.05, q[2]! * 0.05, 2) * 1.4
        const shoulder = smooth(0.25, 0.75, bed - Math.floor(bed)) * (0.5 + 0.5 * wave(Math.floor(bed) * 7.3, 2.1))
        const r = r0 * (1 + joints * 0.62 + shoulder * 0.1 + waves(q[0]! * 0.2 + q[1]! * 0.11, q[2]! * 0.2, 4) * 0.26)
        return point(p[0] + way[0]! * r, p[1] + way[1]! * r, p[2] + way[2]! * r, 0, 1000, 0, 1)
      })
    })
    for (let i = 0; i < rings.length - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const [a, b] = [rings[i]![k]!, rings[i]![(k + 1) % sides]!]
        const [c, d] = [rings[i + 1]![k]!, rings[i + 1]![(k + 1) % sides]!]
        triangle(a, c, b)
        triangle(b, c, d)
      }
    }
  }

  for (const { z, out, radius, height } of towers) {
    const [x] = place(ground, z, out)
    const rows = 44
    const path = Array.from({ length: rows }, (_, i): Vec => {
      const y = -4 + (i / (rows - 1)) * (height + 4)
      return [x + waves(i * 0.13 + z, 3, 2) * radius * 0.35, y, z]
    })
    // A broad foot, steep sides and a flat, broken top.
    const girth = (t: number) =>
      radius * (1.55 - 0.45 * smooth(0, 0.35, t) - 0.45 * t) * Math.sqrt(1 - smooth(0.8, 1, t) * 0.998)
    rock(path, 64, girth, () => [[1, 0, 0], [0, 0, 1]])
  }
  for (const { z, out, turn, span, height, thick } of gates) {
    const [x] = place(ground, z, out)
    const along: Vec = [Math.cos(turn), 0, Math.sin(turn)]
    const through: Vec = [-Math.sin(turn), 0, Math.cos(turn)]
    const rows = 90
    const bow = (t: number) => {
      const angle = Math.PI * (1 - t)
      return [Math.cos(angle) * span * (1 - 0.12 * Math.sin(angle)), Math.sin(angle) ** 0.62 * height - 5] as const
    }
    const path = Array.from({ length: rows }, (_, i): Vec => {
      const [a, y] = bow(i / (rows - 1))
      return [x + along[0] * a, y, z + along[2] * a]
    })
    rock(path, 44, t => thick * (1.25 - 0.5 * Math.sin(Math.PI * t) + 0.18 * Math.sin(t * 9)), t => {
      const [a0, y0] = bow(Math.max(0, t - 0.02))
      const [a1, y1] = bow(Math.min(1, t + 0.02))
      const long = Math.hypot(a1 - a0, y1 - y0) || 1
      const [da, dy] = [(a1 - a0) / long, (y1 - y0) / long]
      return [[-dy * along[0], da, -dy * along[2]], through]
    })
  }
  return build()
}
