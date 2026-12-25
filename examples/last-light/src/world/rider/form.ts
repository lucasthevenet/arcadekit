import { add, cross, dot, scale, sub, unit, type Vec } from "../mesh.ts"

/** Roughly the distance to a surface, negative inside. Bodies and clothes are sculpted from these. */
export type Field = (x: number, y: number, z: number) => number

/** Melt shapes into each other. `soft` is how many metres apart they begin to do so. */
export function join(soft: number, ...fields: readonly Field[]): Field {
  const [first, ...rest] = fields as [Field, ...Field[]]
  return (x, y, z) => {
    let d = first(x, y, z)
    for (const field of rest) {
      const other = field(x, y, z)
      const h = Math.max(soft - Math.abs(d - other), 0) / soft
      d = Math.min(d, other) - h * h * soft * 0.25
    }
    return d
  }
}

/** The same shape on the other side of the body as well. */
export const both = (field: Field): Field => (x, y, z) => field(Math.abs(x), y, z)

/** A bone with flesh: a round bar that may be thicker at one end. */
export function bar(a: Vec, b: Vec, ra: number, rb = ra): Field {
  const [ax, ay, az] = a
  const [dx, dy, dz] = sub(b, a)
  const square = dx * dx + dy * dy + dz * dz || 1
  return (x, y, z) => {
    const px = x - ax
    const py = y - ay
    const pz = z - az
    const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / square))
    const qx = px - dx * t
    const qy = py - dy * t
    const qz = pz - dz * t
    return Math.sqrt(qx * qx + qy * qy + qz * qz) - ra - (rb - ra) * t
  }
}

export function ball([cx, cy, cz]: Vec, [sx, sy, sz]: Vec): Field {
  const least = Math.min(sx, sy, sz)
  return (x, y, z) => {
    const px = (x - cx) / sx
    const py = (y - cy) / sy
    const pz = (z - cz) / sz
    const n = Math.sqrt(px * px + py * py + pz * pz)
    if (n < 1e-3) return -least
    const slope = Math.sqrt((px * px) / (sx * sx) + (py * py) / (sy * sy) + (pz * pz) / (sz * sz))
    return (n * (n - 1)) / slope
  }
}

/** Where along the axis, 0 to 1, and how far the outline reaches there to the right, left, front and back. */
export type Row = readonly [at: number, right: number, left: number, front: number, back: number]

const steps = 64

/** Rows of a table made smooth, read back quickly. */
function curve(rows: readonly Row[], column: 1 | 2 | 3 | 4) {
  const slope = (i: number) => {
    const [a, b] = [rows[Math.max(0, i - 1)]!, rows[Math.min(rows.length - 1, i + 1)]!]
    return (b[column] - a[column]) / (b[0] - a[0] || 1)
  }
  let i = 0
  return Float32Array.from({ length: steps + 2 }, (_, n) => {
    const t = Math.min(1, n / steps)
    while (i < rows.length - 2 && t > rows[i + 1]![0]) i++
    const [a, b] = [rows[i]!, rows[i + 1]!]
    const span = b[0] - a[0]
    const k = Math.min(1, Math.max(0, (t - a[0]) / span))
    const [k2, k3] = [k * k, k * k * k]
    return (
      a[column] * (2 * k3 - 3 * k2 + 1) + slope(i) * span * (k3 - 2 * k2 + k) +
      b[column] * (3 * k2 - 2 * k3) + slope(i + 1) * span * (k3 - k2)
    )
  })
}

/**
 * Outlines strung along an axis: a trunk, a leg, a sleeve. `right` and `front` say how the outlines lie, and `box`
 * squares them: 2 is an ellipse.
 */
export function loft(from: Vec, to: Vec, right: Vec, front: Vec, rows: readonly Row[], box = 2): Field {
  const size = Math.hypot(...sub(to, from))
  const axis = unit(sub(to, from))
  const side = unit(sub(right, scale(axis, dot(axis, right))))
  let fore = cross(axis, side)
  if (dot(fore, front) < 0) fore = scale(fore, -1)
  const [r, l, f, b] = [curve(rows, 1), curve(rows, 2), curve(rows, 3), curve(rows, 4)]
  const [ox, oy, oz] = from
  const [ax, ay, az] = axis
  const [sx, sy, sz] = side
  const [fx, fy, fz] = fore
  return (x, y, z) => {
    const px = x - ox
    const py = y - oy
    const pz = z - oz
    const at = px * ax + py * ay + pz * az
    const u = px * sx + py * sy + pz * sz
    const v = px * fx + py * fy + pz * fz
    const t = Math.min(steps, Math.max(0, (at / size) * steps))
    const i = Math.floor(t)
    const wide = u > 0 ? r : l
    const deep = v > 0 ? f : b
    const nu = Math.abs(u) / (wide[i]! + (wide[i + 1]! - wide[i]!) * (t - i))
    const nv = Math.abs(v) / (deep[i]! + (deep[i + 1]! - deep[i]!) * (t - i))
    const n = box === 2 ? Math.sqrt(nu * nu + nv * nv) : (nu ** box + nv ** box) ** (1 / box)
    const out = n < 1e-3 ? -Math.min(wide[i]!, deep[i]!) : Math.sqrt(u * u + v * v) * (1 - 1 / n)
    const beyond = at < 0 ? -at : at - size
    if (beyond <= 0) return out * 0.92
    return out > 0 ? Math.sqrt(out * out + beyond * beyond) : Math.max(beyond, out)
  }
}

/** The side of a plane that `out` points to is positive. */
export const plane = (point: Vec, out: Vec): Field => {
  const n = unit(out)
  const d = dot(point, n)
  return (x, y, z) => x * n[0] + y * n[1] + z * n[2] - d
}

export interface Sheet {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly triangles: Uint32Array
}

export interface Cast {
  readonly field: Field
  /** Where this is positive the surface is left open: a hem, a collar, the end of a sleeve. */
  readonly open?: Field
  readonly low: Vec
  readonly high: Vec
  /** Metres between two vertices. */
  readonly cell: number
}

/** The slope of a field at a point as a unit vector, and the value there as the fourth number. */
function feel(field: Field, x: number, y: number, z: number, out: Float64Array) {
  const e = 0.0014
  // Four corners of a tetrahedron are enough for both.
  const a = field(x + e, y - e, z - e)
  const b = field(x - e, y - e, z + e)
  const c = field(x - e, y + e, z - e)
  const d = field(x + e, y + e, z + e)
  const gx = a - b - c + d
  const gy = c - a - b + d
  const gz = b - a - c + d
  const size = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1
  out[0] = gx / size
  out[1] = gy / size
  out[2] = gz / size
  out[3] = (a + b + c + d) / 4
}

// The eight corners of a cell and its twelve edges.
const cornerX = [0, 1, 0, 1, 0, 1, 0, 1]
const cornerY = [0, 0, 1, 1, 0, 0, 1, 1]
const cornerZ = [0, 0, 0, 0, 1, 1, 1, 1]
const edges = cornerX.flatMap((_, a) => [1, 2, 4].filter(bit => !(a & bit)).map(bit => [a, a | bit] as const))
const edgeA = edges.map(([a]) => a)
const edgeB = edges.map(([, b]) => b)

/** Pull a skin of even triangles over a field: one vertex for each cell of a grid that the surface runs through. */
export function skin({ field, open, low, high, cell }: Cast): Sheet {
  const [nx, ny, nz] = sub(high, low).map(d => Math.ceil(d / cell / 4) * 4 + 1) as unknown as Vec
  const [lx, ly, lz] = low
  const values = new Float32Array(nx * ny * nz).fill(NaN)
  const strides = [1, nx, nx * ny] as const
  const blocks: number[] = []
  // Only blocks of 4 x 4 x 4 cells that the surface can touch are looked at.
  const near = cell * 4 * 0.87 * 1.25
  for (let k = 0; k < nz - 1; k += 4) {
    for (let j = 0; j < ny - 1; j += 4) {
      for (let i = 0; i < nx - 1; i += 4) {
        const [cx, cy, cz] = [lx + (i + 2) * cell, ly + (j + 2) * cell, lz + (k + 2) * cell]
        if (Math.abs(field(cx, cy, cz)) > near || (open && open(cx, cy, cz) > near + cell)) continue
        blocks.push(i, j, k)
        for (let c = k; c <= k + 4; c++) {
          for (let b = j; b <= j + 4; b++) {
            let at = i + nx * (b + ny * c)
            for (let a = i; a <= i + 4; a++, at++) {
              if (values[at] !== values[at]) values[at] = field(lx + a * cell, ly + b * cell, lz + c * cell)
            }
          }
        }
      }
    }
  }

  const ids = new Int32Array(values.length).fill(-1)
  const points: number[] = []
  const d = new Float64Array(8)
  for (let block = 0; block < blocks.length; block += 3) {
    for (let c = 0; c < 64; c++) {
      const i = blocks[block]! + (c & 3)
      const j = blocks[block + 1]! + ((c >> 2) & 3)
      const k = blocks[block + 2]! + (c >> 4)
      const at = i + nx * (j + ny * k)
      let inside = 0
      for (let n = 0; n < 8; n++) {
        d[n] = values[at + cornerX[n]! + nx * (cornerY[n]! + ny * cornerZ[n]!)]!
        if (d[n]! < 0) inside++
      }
      if (inside === 0 || inside === 8) continue
      let x = 0
      let y = 0
      let z = 0
      let count = 0
      for (let e = 0; e < 12; e++) {
        const a = edgeA[e]!
        const b = edgeB[e]!
        if (d[a]! < 0 === d[b]! < 0) continue
        const t = d[a]! / (d[a]! - d[b]!)
        x += cornerX[a]! + (cornerX[b]! - cornerX[a]!) * t
        y += cornerY[a]! + (cornerY[b]! - cornerY[a]!) * t
        z += cornerZ[a]! + (cornerZ[b]! - cornerZ[a]!) * t
        count++
      }
      ids[at] = points.length / 3
      points.push(lx + (i + x / count) * cell, ly + (j + y / count) * cell, lz + (k + z / count) * cell)
    }
  }

  let faces: number[] = []
  for (let block = 0; block < blocks.length; block += 3) {
    for (let c = 0; c < 64; c++) {
      const row = blocks[block + 1]! + ((c >> 2) & 3) + ny * (blocks[block + 2]! + (c >> 4))
      const at = blocks[block]! + (c & 3) + nx * row
      for (let axis = 0; axis < 3; axis++) {
        const inside = values[at]! < 0
        const other = values[at + strides[axis]!]!
        if (other !== other || inside === other < 0) continue
        const u = strides[(axis + 1) % 3]!
        const v = strides[(axis + 2) % 3]!
        const [a, b, e, f] = [ids[at] ?? -1, ids[at - u] ?? -1, ids[at - u - v] ?? -1, ids[at - v] ?? -1]
        if (a < 0 || b < 0 || e < 0 || f < 0) continue
        if (inside) faces.push(a, b, e, a, e, f)
        else faces.push(f, e, b, f, b, a)
      }
    }
  }

  let positions = new Float32Array(points)
  const touch = new Float64Array(4)
  const settle = (at: number) => {
    feel(field, positions[at]!, positions[at + 1]!, positions[at + 2]!, touch)
    for (let axis = 0; axis < 3; axis++) positions[at + axis]! -= touch[axis]! * touch[3]!
  }
  // Spread the vertices evenly, and lay them back on the surface each time.
  const ring = neighbours(positions.length / 3, faces)
  for (let round = 0; round < 3; round++) {
    positions = relax(positions, 3, ring, 0.6)
    for (let v = 0; v < positions.length; v += 3) settle(v)
  }

  if (open) {
    const over = Float32Array.from({ length: positions.length / 3 }, (_, v) =>
      open(positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!)
    )
    const kept: number[] = []
    for (let i = 0; i < faces.length; i += 3) {
      const [a, b, c] = [faces[i]!, faces[i + 1]!, faces[i + 2]!]
      if (over[a]! < 0 || over[b]! < 0 || over[c]! < 0) kept.push(a, b, c)
    }
    faces = kept
    // The last row of vertices moves onto the edge of the opening.
    for (const v of new Set(faces)) {
      if (over[v]! <= 0) continue
      const at = v * 3
      for (let step = 0; step < 3; step++) {
        feel(open, positions[at]!, positions[at + 1]!, positions[at + 2]!, touch)
        for (let axis = 0; axis < 3; axis++) positions[at + axis]! -= touch[axis]! * Math.max(0, touch[3]!)
        settle(at)
      }
    }
  }

  // Leave out the vertices that no face uses any more.
  const names = new Int32Array(positions.length / 3).fill(-1)
  const used: number[] = []
  const triangles = Uint32Array.from(faces, v => {
    if (names[v]! < 0) names[v] = used.push(v) - 1
    return names[v]!
  })
  const out = new Float32Array(used.length * 3)
  const normals = new Float32Array(used.length * 3)
  used.forEach((v, i) => {
    out.set(positions.subarray(v * 3, v * 3 + 3), i * 3)
    feel(field, out[i * 3]!, out[i * 3 + 1]!, out[i * 3 + 2]!, touch)
    normals.set(touch.subarray(0, 3), i * 3)
  })
  return { positions: out, normals, triangles }
}

/** The vertices each vertex shares an edge with: where its list starts, and all lists behind each other. */
export interface Ring {
  readonly starts: Uint32Array
  readonly others: Uint32Array
}

export function neighbours(count: number, triangles: ArrayLike<number>): Ring {
  const lists: number[][] = Array.from({ length: count }, () => [])
  const link = (a: number, b: number) => {
    if (!lists[a]!.includes(b)) lists[a]!.push(b)
    if (!lists[b]!.includes(a)) lists[b]!.push(a)
  }
  for (let i = 0; i < triangles.length; i += 3) {
    link(triangles[i]!, triangles[i + 1]!)
    link(triangles[i + 1]!, triangles[i + 2]!)
    link(triangles[i + 2]!, triangles[i]!)
  }
  const starts = new Uint32Array(count + 1)
  lists.forEach((list, v) => { starts[v + 1] = starts[v]! + list.length })
  return { starts, others: Uint32Array.from(lists.flat()) }
}

/** Move the values of every vertex some way towards the mean of its neighbours. */
export function relax(values: Float32Array<ArrayBuffer>, width: number, { starts, others }: Ring, share: number) {
  const next = new Float32Array(values.length)
  for (let v = 0; v < starts.length - 1; v++) {
    const [first, end] = [starts[v]!, starts[v + 1]!]
    const part = share / Math.max(1, end - first)
    for (let c = 0; c < width; c++) {
      let sum = 0
      for (let i = first; i < end; i++) sum += values[others[i]! * width + c]!
      next[v * width + c] = values[v * width + c]! * (1 - share) + sum * part
    }
  }
  return next
}

/** A point on the line from one place to another. */
export const between = (a: Vec, b: Vec, t: number): Vec => add(a, scale(sub(b, a), t))
