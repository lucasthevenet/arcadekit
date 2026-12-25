import { cliff, coves, farShore, hills, outcrop } from "./capes.ts"
import type { Course } from "./courses.ts"
import { crests, wave, waves } from "./relief.ts"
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
  /** Metres inland from the waterline, negative over the sea. */
  readonly shore: (x: number, z: number) => number
}

/** The lower of two heights, rounded where they are less than `soft` metres apart. */
function lower(a: number, b: number, soft: number) {
  const t = Math.max(0, soft - Math.abs(a - b)) / soft
  return Math.min(a, b) - t * t * soft * 0.25
}

// The road decides the land within this many metres. Beyond it the hills take over.
const cell = 8
const around = 440
const spacing = 4

/**
 * Three things decide the height of a point. Beside the road it is the course's own profile. Further out it is a slope
 * whose level follows the road, the more loosely the further away. Far out hills and headlands stand by themselves, and
 * the sea cuts all of them off.
 */
export function ground({ road, profile }: Course): Ground {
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

  // ---- a coarse map around the road: which metre is nearest, how far it is, and how high the road runs about there
  const x0 = west - around
  const z0 = north - around
  const nx = Math.ceil((east - west + 2 * around) / cell) + 1
  const nz = Math.ceil((south - north + 2 * around) / cell) + 1
  const nearest = new Int16Array(nx * nz)
  const aside = new Float32Array(nx * nz)
  const level = new Float32Array(nx * nz)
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
      points.push(px[row]! + ahead[row]! * past, py[row]! - fall, pz[row]! - right[row]! * past, row, beyond)
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * cell
        const z = z0 + j * cell
        let best = Infinity
        let real = Infinity
        let at = 0
        let sum = 0
        let weight = 0
        for (let k = 0; k < points.length; k += 5) {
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

  // ---- the shore: as far from the road as a slope needs to come down from it
  const shoreStep = 10
  const coastline = new Float32Array(Math.ceil((south - north + 1200) / shoreStep) + 1)
  const coastStart = north - 600
  {
    const raw = Array.from(coastline, (_, i) => {
      const z = coastStart + i * shoreStep
      // The road runs north all the way, so it crosses each line of latitude once.
      let row = 0
      while (row < rows - 1 && pz[row]! > z) row++
      const y = py[row]!
      const foot = 10 + y * 0.19
      return px[row]! - Math.max(60, (y - foot) / 0.66 + foot * 0.6 + 6)
    })
    const reach = 9
    raw.forEach((_, i) => {
      let sum = 0
      let weight = 0
      for (let k = -reach; k <= reach; k++) {
        const w = 1 + Math.cos((k / (reach + 1)) * Math.PI)
        sum += w * raw[Math.max(0, Math.min(raw.length - 1, i + k))]!
        weight += w
      }
      const z = coastStart + i * shoreStep
      const wild = Math.max(smooth(south + 60, south + 560, z), smooth(north - 90, north - 560, z))
      coastline[i] = mix(sum / weight, farShore(z), wild)
    })
  }
  const coastEnd = coastStart + (coastline.length - 1) * shoreStep
  function shoreAt(z: number) {
    if (z <= coastStart || z >= coastEnd) return farShore(z)
    const f = (z - coastStart) / shoreStep
    const i = Math.min(coastline.length - 2, Math.floor(f))
    return mix(coastline[i]!, coastline[i + 1]!, f - i)
  }
  function shore(x: number, z: number) {
    const slant = (shoreAt(z + 25) - shoreAt(z - 25)) / 50
    const away = Math.max(0, north - z, z - south)
    return (x - shoreAt(z)) / Math.sqrt(1 + slant * slant) + coves(x, z, away)
  }

  /** The slope the road was cut into, `u` metres right of it, measured from the level of the road. */
  function slope(x: number, z: number, u: number) {
    const uneven = wave(x * 0.006 + 2, z * 0.006 + 7)
    if (u > 0) {
      const r = Math.max(0, u - 5)
      const top = 74 + 38 * uneven
      const climb = top * (1 - Math.exp((-r * (0.36 + 0.1 * uneven)) / top))
      const gully = (1 - crests(x * 0.0085 + 0.4 * uneven, z * 0.0085 + 3, 4)) * Math.min(17, r * 0.16)
      const face = outcrop(x, z) * smooth(9, 26, r) * (2.4 + 2.6 * waves(x * 0.13, z * 0.13, 4))
      return 1.4 + climb - gully + face + waves(x * 0.07, z * 0.07, 4) * Math.min(1.9, r * 0.09)
    }
    const l = Math.max(0, -u - 9)
    const gully = (1 - crests(x * 0.011 + 0.5 * uneven, z * 0.011 + 9, 4)) * Math.min(13, l * 0.16)
    const lumps = waves(x * 0.06 + 4, z * 0.06, 4) * Math.min(2.6, l * 0.12)
    return -0.4 - l * (0.64 + 0.1 * uneven) - gully + lumps
  }

  function height(x: number, z: number) {
    const inside = x > x0 && z > z0 && x < x0 + (nx - 1) * cell && z < z0 + (nz - 1) * cell
    let from = 1
    let beside = 0
    if (inside) {
      const u = read(aside, x, z)
      if (Math.abs(u) < 34) {
        const at = near(x, z)
        const out = Math.abs(at.u)
        // The land closes over both ends of the road.
        const share = smooth(0, 12, Math.min(at.s, rows - 1 - at.s)) * (1 - smooth(11, 27, out))
        if (share > 0) {
          const y = mix(py[Math.floor(at.s)]!, py[Math.min(rows - 1, Math.floor(at.s) + 1)]!, at.s % 1)
          const own = y + (out < halfWidth ? crown(at.u) : profile(at.s, at.u))
          if (share === 1) return own
          from = 1 - share
          beside = own
        }
      }
      return from === 1 ? open(x, z, u) : mix(beside, open(x, z, u), from)
    }
    return open(x, z, null)
  }

  function open(x: number, z: number, u: number | null) {
    const inland = shore(x, z)
    const far = u === null ? 1 : read(wild, x, z)
    let land = 0
    if (u !== null && far < 1) {
      // The slope stays dry as far as the shore. Beside the road that takes a low shelf, so the sea stays in view, and
      // further off a hill.
      const rising = inland * mix(0.06, 0.42, smooth(25, 110, Math.abs(u)))
      const lumps = waves(x * 0.02 + 5, z * 0.02, 4) * Math.min(9, rising * 0.3)
      const shelf = 1.2 + 80 * (1 - Math.exp(-rising / 80)) + lumps
      land += (1 - far) * -lower(-read(level, x, z) - slope(x, z, u), -shelf, 6)
    }
    if (far > 0) land += far * hills(x, z, inland)
    // The rock face at the shore cuts all of it off.
    return lower(land, cliff(x, z, inland), 5)
  }

  return { near, height, shore }
}
