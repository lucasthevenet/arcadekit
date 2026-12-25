import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { clamp, crown, halfWidth, mix, smooth } from "../road/road.ts"
import type { Vec } from "./mesh.ts"

/**
 * One vertex is 32 bytes: position f32x3, normal snorm16x4 with the share of the sun that far hills leave in w, the
 * place beside the road f32x2, and unorm8x4 with openness to the sky, dampness and bare rock.
 */
export const stride = 32
export const layout: GPUVertexBufferLayout = {
  arrayStride: stride,
  attributes: [
    { shaderLocation: 0, offset: 0, format: "float32x3" },
    { shaderLocation: 1, offset: 12, format: "snorm16x4" },
    { shaderLocation: 2, offset: 20, format: "float32x2" },
    { shaderLocation: 3, offset: 28, format: "unorm8x4" }
  ]
}

/** Some triangles that lie close together, and the ball around them. */
export interface Block {
  readonly first: number
  readonly count: number
  readonly middle: Vec
  readonly radius: number
}
export interface Shape {
  readonly vertices: Uint8Array
  readonly indices: Uint32Array
  readonly blocks: readonly Block[]
}

/** Points and triangles before they are packed. The normal of a point comes from the triangles around it. */
export function weave() {
  const points: number[] = []
  const traits: number[] = []
  const indices: number[] = []
  const starts: number[] = []

  /** Openness follows from the shape unless `open` gives it, and then `damp` is stored as it is too. */
  const point = (x: number, y: number, z: number, s = 0, u = 1000, damp = 0, bare = 0, sun = 1, open = -1) => {
    points.push(x, y, z)
    traits.push(s, u, damp, bare, sun, open)
    return points.length / 3 - 1
  }
  const triangle = (a: number, b: number, c: number) => void indices.push(a, b, c)
  /** What follows belongs to another block. */
  const cut = () => {
    if (starts.at(-1) !== indices.length) starts.push(indices.length)
  }

  function build(): Shape {
    const count = points.length / 3
    const normals = new Float64Array(count * 3)
    // How far the neighbours stand above a point on average, as a slope: hollows are positive.
    const hollow = new Float32Array(count)
    const links = new Uint16Array(count)
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3]
      const [ux, uy, uz] = [points[b]! - points[a]!, points[b + 1]! - points[a + 1]!, points[b + 2]! - points[a + 2]!]
      const [vx, vy, vz] = [points[c]! - points[a]!, points[c + 1]! - points[a + 1]!, points[c + 2]! - points[a + 2]!]
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const ab = uy / (Math.hypot(ux, uz) + 0.01)
      const ac = vy / (Math.hypot(vx, vz) + 0.01)
      hollow[a / 3]! += ab + ac
      hollow[b / 3]! -= ab
      hollow[c / 3]! -= ac
      links[a / 3]! += 2
      links[b / 3]!++
      links[c / 3]!++
      for (const at of [a, b, c]) {
        normals[at]! += nx
        normals[at + 1]! += ny
        normals[at + 2]! += nz
      }
    }
    const bytes = new ArrayBuffer(count * stride)
    const floats = new Float32Array(bytes)
    const shorts = new Int16Array(bytes)
    const octets = new Uint8Array(bytes)
    const byte = (x: number) => Math.round(clamp(x, 0, 1) * 255)
    for (let i = 0; i < count; i++) {
      const [x, y, z] = [normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!]
      const long = Math.sqrt(x * x + y * y + z * z) || 1
      const [s, u, damp] = [traits[i * 6]!, traits[i * 6 + 1]!, traits[i * 6 + 2]!]
      const [bare, sun, open] = [traits[i * 6 + 3]!, traits[i * 6 + 4]!, traits[i * 6 + 5]!]
      const sunk = hollow[i]! / Math.max(1, links[i]!)
      floats[i * 8] = points[i * 3]!
      floats[i * 8 + 1] = points[i * 3 + 1]!
      floats[i * 8 + 2] = points[i * 3 + 2]!
      shorts[i * 16 + 6] = (x / long) * 32767
      shorts[i * 16 + 7] = (y / long) * 32767
      shorts[i * 16 + 8] = (z / long) * 32767
      shorts[i * 16 + 9] = clamp(sun, 0, 1) * 32767
      floats[i * 8 + 5] = s
      floats[i * 8 + 6] = u
      const seen = (0.55 + (0.45 * Math.max(0, y)) / long) * (1 - clamp(sunk * 1.6, -0.1, 0.5))
      octets[i * 32 + 28] = byte(open < 0 ? seen : open)
      octets[i * 32 + 29] = byte(open < 0 ? damp + sunk * 1.3 : damp)
      octets[i * 32 + 30] = byte(bare)
    }
    const packed = new Uint32Array(indices)
    const blocks = starts.flatMap((first, i): readonly Block[] => {
      const end = starts[i + 1] ?? indices.length
      if (end === first) return []
      const low = [Infinity, Infinity, Infinity]
      const high = [-Infinity, -Infinity, -Infinity]
      for (let k = first; k < end; k++) {
        for (let axis = 0; axis < 3; axis++) {
          const n = points[packed[k]! * 3 + axis]!
          if (n < low[axis]!) low[axis] = n
          if (n > high[axis]!) high[axis] = n
        }
      }
      const middle = low.map((n, axis) => (n + high[axis]!) / 2) as unknown as Vec
      return [{ first, count: end - first, middle, radius: Math.hypot(...low.map((n, axis) => high[axis]! - n)) / 2 }]
    })
    return { vertices: new Uint8Array(bytes), indices: packed, blocks }
  }
  return { point, triangle, cut, build }
}

const kerb = halfWidth + 1
/** Beyond this the height grid takes over from the strips that follow the road. */
const rim = 14.5

/** The asphalt with its ragged edge. */
export function roadStrip({ road, profile }: Course): Shape {
  const half = [0, 0.95, 1.9, 2.8, halfWidth, halfWidth + 0.35, kerb]
  const across = [...half.slice(1).reverse().map(u => -u), ...half]
  return strip(road.length, across, (s, u) => {
    const p = road.at(s)
    const lift = Math.abs(u) <= halfWidth ? crown(u) : profile(s, u)
    return [p.x + Math.cos(p.heading) * u, p.y + lift, p.z + Math.sin(p.heading) * u]
  })
}

/** The ground beside the road, in rows that turn with it. No bend is tighter than the strip is wide, so none fold. */
export function verge({ road }: Course, ground: Ground, side: -1 | 1): Shape {
  const steps = [kerb, 5.1, 5.55, 6.05, 6.6, 7.2, 7.9, 8.7, 9.6, 10.6, 11.7, 12.9, rim]
  const across = side < 0 ? steps.map(u => -u).reverse() : steps
  return strip(road.length, across, (s, u) => {
    const p = road.at(s)
    const x = p.x + Math.cos(p.heading) * u
    const z = p.z + Math.sin(p.heading) * u
    // The outer edge dives under the grid, so the seam is a line where two like surfaces cross.
    return [x, ground.height(x, z) - (Math.abs(u) === rim ? 0.9 : 0), z]
  })
}

function strip(length: number, across: readonly number[], at: (s: number, u: number) => Vec): Shape {
  const { point, triangle, cut, build } = weave()
  const rows = Math.floor(length)
  const width = across.length
  for (let r = 0; r <= rows; r++) for (const u of across) point(...at(r, u), r, u)
  for (let r = 0; r < rows; r++) {
    if (r % 24 === 0) cut()
    for (let c = 0; c < width - 1; c++) {
      const a = r * width + c
      triangle(a, a + 1, a + width)
      triangle(a + 1, a + width + 1, a + width)
    }
  }
  return build()
}

/** How far the land goes on. */
export interface Country {
  /** Its north-west corner, and its side in metres, a power of two. */
  readonly corner: readonly [x: number, z: number]
  readonly side: number
  /** How much coarser than usual the land may be at a place that a ride never shows well. 1 or more. */
  readonly coarse?: (x: number, z: number) => number
}

/** The side of the smallest square in metres. */
const least = 2

/**
 * All land beyond the strips: squares that grow with their distance from the road. Each one is a fan around its middle
 * and takes in the corners of smaller neighbours, so no gap opens where two sizes meet.
 */
export function country(course: Course, ground: Ground, land: Country): Shape {
  const { road } = course
  const { corner, coarse = () => 1 } = land
  /** How many of the smallest squares the land is wide. */
  const span = land.side / least
  const { point, triangle, cut, build } = weave()
  const marks: number[] = []
  for (let s = 0; s <= road.length; s += 30) marks.push(road.at(s).x, road.at(s).z)
  const away = (x: number, z: number) => {
    let best = Infinity
    for (let i = 0; i < marks.length; i += 2) best = Math.min(best, (x - marks[i]!) ** 2 + (z - marks[i + 1]!) ** 2)
    return Math.sqrt(best)
  }

  // A square is known by its corner and its side, all three counted in smallest squares.
  const split = new Set<number>()
  const name = (i: number, j: number, step: number) => (i * 2 * span + j) * 16 + Math.log2(step)
  const wanted = (x: number, z: number) => {
    const distance = away(x, z)
    return Math.max(least, Math.min((distance - 14) * 0.075, 5.5 + distance * 0.017) * coarse(x, z))
  }
  const sea = (x: number, z: number, size: number) => ground.shore(x, z) < -size * 0.75 - 90 - away(x, z) * 0.02
  const leaves: number[] = []
  function part(i: number, j: number, step: number) {
    const size = step * least
    const x = corner[0] + i * least + size / 2
    const z = corner[1] + j * least + size / 2
    if (size < 1024 && sea(x, z, size)) return
    if (step === 1 || size * 0.75 < wanted(x, z)) {
      leaves.push(i, j, step)
      return
    }
    split.add(name(i, j, step))
    const half = step / 2
    for (const [a, b] of [[0, 0], [half, 0], [0, half], [half, half]] as const) part(i + a, j + b, half)
  }
  part(0, 0, span)

  const sun = shadows(course, ground, land)
  const known = new Map<number, number>()
  const beside = new Map<number, number>()
  const vertex = (i: number, j: number) => {
    const key = i * 4 * span + j
    const found = known.get(key)
    if (found !== undefined) return found
    const x = corner[0] + i * least / 2
    const z = corner[1] + j * least / 2
    let y = ground.height(x, z)
    let s = 0
    let u = 1000
    if (away(x, z) < 150) {
      const near = ground.near(x, z)
      s = near.s
      u = near.u
      // Under the strips the grid sinks out of sight.
      if (s > 0 && s < road.length) y -= Math.min(2.5, Math.max(0, 13.2 - Math.abs(u)) * 0.6)
    }
    const id = point(x, y, z, s, u, 0, ground.bare(x, z, u), sun(x, y, z))
    known.set(key, id)
    beside.set(id, s > 0 && s < road.length ? Math.abs(u) : 1000)
    return id
  }
  /** The corners along an edge but for its last. The square is on the left of the way, and a neighbour on the right. */
  function edge(ring: number[], i: number, j: number, di: number, dj: number, step: number) {
    const ni = di < 0 || dj > 0 ? i - step : i
    const nj = di < 0 || dj < 0 ? j - step : j
    if (step > 1 && split.has(name(ni, nj, step))) {
      const half = step / 2
      edge(ring, i, j, di, dj, half)
      edge(ring, i + di * half, j + dj * half, di, dj, half)
    } else ring.push(vertex(i * 2, j * 2))
  }
  let blockSize = Infinity
  for (let n = 0; n < leaves.length; n += 3) {
    const [i, j, step] = [leaves[n]!, leaves[n + 1]!, leaves[n + 2]!]
    if (blockSize > 1500) {
      cut()
      blockSize = 0
    }
    const ring: number[] = []
    edge(ring, i, j + step, 1, 0, step)
    edge(ring, i + step, j + step, 0, -1, step)
    edge(ring, i + step, j, -1, 0, step)
    edge(ring, i, j, 0, 1, step)
    const middle = vertex(i * 2 + step, j * 2 + step)
    if (Math.max(...ring.map(id => beside.get(id)!)) < 11.5) continue
    ring.forEach((id, k) => triangle(middle, id, ring[(k + 1) % ring.length]!))
    blockSize += ring.length * 3
  }
  return build()
}

/** How much of the sun the far hills leave to a point. The sun's own map ends with the land beside the road. */
function shadows({ evening, road }: Course, ground: Ground, { corner: [x0, z0], side }: Country) {
  const cell = 60
  const n = Math.ceil(side / cell) + 1
  const heights = new Float32Array(n * n)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) heights[j * n + i] = ground.height(x0 + i * cell, z0 + j * cell)
  }
  const at = (x: number, z: number) => {
    const fx = (x - x0) / cell
    const fz = (z - z0) / cell
    if (fx < 0 || fz < 0 || fx >= n - 1 || fz >= n - 1) return 0
    const at = Math.floor(fz) * n + Math.floor(fx)
    const [u, v] = [fx % 1, fz % 1]
    return mix(mix(heights[at]!, heights[at + 1]!, u), mix(heights[at + n]!, heights[at + n + 1]!, u), v)
  }
  const [sx, sy, sz] = evening.sun
  const flat = Math.hypot(sx, sz)
  const middle = road.at(road.length / 2)
  return (x: number, y: number, z: number) => {
    // The sun's map covers the land near the road and is far sharper than this.
    const share = smooth(560, 760, Math.hypot(x - middle.x, z - middle.z))
    if (share === 0) return 1
    let seen = 1
    for (let t = 90; t < 5200; t *= 1.22) {
      const clear = (y + 6 + (t * sy) / flat - at(x + (sx / flat) * t, z + (sz / flat) * t)) / t
      seen = Math.min(seen, smooth(-0.012, 0.016, clear))
    }
    return 1 - share * (1 - seen)
  }
}
