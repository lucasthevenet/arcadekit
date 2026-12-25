import type { Beside, Course } from "./courses.ts"
import { clamp, crown, halfWidth, mix, smooth } from "./road.ts"

/** Where a point lies as seen from the road: metres along it, metres to the right of it. */
export interface Near {
  readonly s: number
  readonly u: number
}

/** The land around a course, asked by world position. */
export interface Ground {
  readonly near: (x: number, z: number) => Near
  readonly height: (x: number, z: number) => number
  /** Metres inland from the waterline, negative over the sea. Infinite on a road without a sea. */
  readonly shore: (x: number, z: number) => number
  /** How far bare rock stands out of the ground, 0 to 1, `u` metres right of the road. */
  readonly bare: (x: number, z: number, u: number) => number
}

// The road counts within this many metres. Beyond it the land stands by itself.
const cell = 8
const around = 440
const spacing = 4
// Where the profile hands over to the land, and where its outer edge is read.
const inner = 11
const outer = 27
const edge = 24

const far: Beside = { u: Infinity, level: 0, rim: 0, wild: 1 }

/** Beside the road the course's own profile decides the height of a point. Further out it fades into the course's land. */
export function ground({ road, profile, relief }: Course): Ground {
  // ---- the road as rows of numbers, one for each metre
  const rows = Math.floor(road.length) + 1
  const px = new Float64Array(rows)
  const py = new Float64Array(rows)
  const pz = new Float64Array(rows)
  const ahead = new Float64Array(rows)
  const right = new Float64Array(rows)
  const curve = new Float64Array(rows)
  let [west, east, north, south] = [Infinity, -Infinity, Infinity, -Infinity]
  for (let i = 0; i < rows; i++) {
    const p = road.at(i)
    px[i] = p.x
    py[i] = p.y
    pz[i] = p.z
    ahead[i] = Math.sin(p.heading)
    right[i] = Math.cos(p.heading)
    curve[i] = p.curvature
    west = Math.min(west, p.x)
    east = Math.max(east, p.x)
    north = Math.min(north, p.z)
    south = Math.max(south, p.z)
  }

  // ---- a coarse map around the road: which metre is nearest, how far it is, and how high the road and its rim run there
  const x0 = west - around
  const z0 = north - around
  const nx = Math.ceil((east - west + 2 * around) / cell) + 1
  const nz = Math.ceil((south - north + 2 * around) / cell) + 1
  const nearest = new Int16Array(nx * nz)
  const aside = new Float32Array(nx * nz)
  const level = new Float32Array(nx * nz)
  const rim = new Float32Array(nx * nz)
  const wild = new Float32Array(nx * nz)
  survey()

  function survey() {
    // The road goes on in the mind beyond both ends, so that the land beside them has a side to be on.
    const points: number[] = []
    const extra = around / spacing
    for (let i = -extra; i * spacing < road.length + around; i++) {
      const s = i * spacing
      const row = Math.max(0, Math.min(rows - 1, s))
      const past = s - row
      const fall = past < 0 ? 0.12 * past : 0
      const beyond = past === 0 ? 0 : 1
      const y = py[row]! - fall
      const rims = [y + profile(row, -edge), y + profile(row, edge)] as const
      points.push(px[row]! + ahead[row]! * past, y, pz[row]! - right[row]! * past, row, beyond, ...rims)
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * cell
        const z = z0 + j * cell
        let best = Infinity
        let real = Infinity
        let at = 0
        let sum = 0
        let rims = 0
        let weight = 0
        for (let k = 0; k < points.length; k += 7) {
          const dx = x - points[k]!
          const dz = z - points[k + 2]!
          const d2 = dx * dx + dz * dz
          if (d2 < best) {
            best = d2
            at = k
          }
          if (d2 < real && points[k + 4] === 0) real = d2
          const w = 1 / ((d2 + 30) * (d2 + 30))
          sum += w * points[k + 1]!
          rims += w * points[k + (dx * right[points[k + 3]!]! + dz * ahead[points[k + 3]!]! < 0 ? 5 : 6)]!
          weight += w
        }
        const row = points[at + 3]!
        const signed = (x - points[at]!) * right[row]! + (z - points[at + 2]!) * ahead[row]!
        const distance = Math.sqrt(best)
        // Every stretch of road pushes a little, so the line half way between two of them is a hollow and no edge.
        const pushed = Math.cbrt(Math.PI / (2 * weight * spacing))
        const n = j * nx + i
        nearest[n] = row
        aside[n] = distance < 10 ? signed : Math.sign(signed) * mix(distance, pushed, smooth(10, 40, distance))
        level[n] = sum / weight
        rim[n] = rims / weight
        wild[n] = smooth(110, around - 30, Math.sqrt(real))
      }
    }
  }

  /** Read a map smoothly: a quadratic spline over 3 x 3 cells has no edges for the evening light to find. */
  function read(map: Float32Array, x: number, z: number) {
    const fx = Math.max(1, Math.min(nx - 2.001, (x - x0) / cell))
    const fz = Math.max(1, Math.min(nz - 2.001, (z - z0) / cell))
    const i = Math.floor(fx + 0.5)
    const j = Math.floor(fz + 0.5)
    const u = fx - i
    const v = fz - j
    const [a, b, c] = [0.5 * (0.5 - u) * (0.5 - u), 0.75 - u * u, 0.5 * (0.5 + u) * (0.5 + u)]
    const [d, e, f] = [0.5 * (0.5 - v) * (0.5 - v), 0.75 - v * v, 0.5 * (0.5 + v) * (0.5 + v)]
    const n = j * nx + i
    return (
      d * (a * map[n - nx - 1]! + b * map[n - nx]! + c * map[n - nx + 1]!) +
      e * (a * map[n - 1]! + b * map[n]! + c * map[n + 1]!) +
      f * (a * map[n + nx - 1]! + b * map[n + nx]! + c * map[n + nx + 1]!)
    )
  }

  function find(x: number, z: number) {
    const i = Math.max(0, Math.min(nx - 1, Math.round((x - x0) / cell)))
    const j = Math.max(0, Math.min(nz - 1, Math.round((z - z0) / cell)))
    let s = nearest[j * nx + i]!
    for (let step = 0; step < 4; step++) {
      const row = Math.round(s)
      const dx = x - px[row]!
      const dz = z - pz[row]!
      const along = dx * ahead[row]! - dz * right[row]!
      const u = dx * right[row]! + dz * ahead[row]!
      const hop = along / Math.max(0.35, 1 - curve[row]! * u)
      const next = clamp(row + clamp(hop, -12, 12), 0, rows - 1)
      if (Math.abs(next - s) < 0.01) return next
      s = next
    }
    return s
  }
  function near(x: number, z: number): Near {
    const s = find(x, z)
    const p = road.at(s)
    const [sin, cos] = [Math.sin(p.heading), Math.cos(p.heading)]
    const u = (x - p.x) * cos + (z - p.z) * sin
    // Beyond the ends of the road, and where the nearest metre was missed, the distance counts and not the side step.
    return { s, u: Math.sign(u || 1) * Math.hypot(x - p.x, z - p.z) }
  }

  function height(x: number, z: number) {
    const inside = x > x0 && z > z0 && x < x0 + (nx - 1) * cell && z < z0 + (nz - 1) * cell
    if (!inside) return relief.land(x, z, far)
    const u = read(aside, x, z)
    const land = () =>
      relief.land(x, z, { u, level: read(level, x, z), rim: read(rim, x, z), wild: read(wild, x, z) })
    if (Math.abs(u) >= outer + 7) return land()
    const at = near(x, z)
    const out = Math.abs(at.u)
    // The land closes over both ends of the road.
    const share = smooth(0, 12, Math.min(at.s, rows - 1 - at.s)) * (1 - smooth(inner, outer, out))
    if (share === 0) return land()
    const y = mix(py[Math.floor(at.s)]!, py[Math.min(rows - 1, Math.floor(at.s) + 1)]!, at.s % 1)
    const own = y + (out < halfWidth ? crown(at.u) : profile(at.s, at.u))
    return share === 1 ? own : mix(own, land(), 1 - share)
  }

  return { near, height, shore: relief.shore ?? (() => Infinity), bare: relief.bare ?? (() => 0) }
}
