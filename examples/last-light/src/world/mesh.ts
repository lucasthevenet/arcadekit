import type { Toolkit } from "./gpu.ts"

export type Vec = readonly [number, number, number]

/**
 * One vertex is 32 bytes: position f32x3, normal snorm16x4, colour unorm8x4, traits unorm8x4 and uv float32 packed
 * as unorm16x2. Every solid in the world shares this format, so one shader draws them all.
 */
export const stride = 32
export const layout: GPUVertexBufferLayout = {
  arrayStride: stride,
  attributes: [
    { shaderLocation: 0, offset: 0, format: "float32x3" },
    { shaderLocation: 1, offset: 12, format: "snorm16x4" },
    { shaderLocation: 2, offset: 20, format: "unorm8x4" },
    { shaderLocation: 3, offset: 24, format: "unorm8x4" },
    { shaderLocation: 4, offset: 28, format: "unorm16x2" }
  ]
}

/** How the solid shader treats a surface. The number, below 8, is stored in the vertex and read back in solid.wgsl. */
export const Kind = { plain: 0, paint: 1, glass: 2, lamp: 3, leaf: 4, metal: 5, rock: 6, bark: 7 } as const
export type Kind = (typeof Kind)[keyof typeof Kind]

export interface Surface {
  /** Linear albedo. */
  readonly color: Vec
  readonly rough?: number
  readonly kind?: Kind
  /** 1 bends fully with the wind, 0 stands still. */
  readonly sway?: number
  /** Lies down where it would hide a rider who fell, as brush and ferns do. Only what sways can. */
  readonly gives?: boolean
  /** How open this point is to the sky. */
  readonly open?: number
  /** Where a leaf grows in its crown, 0 in the heart to 1 at the rim. The crown shades itself where this is given. */
  readonly out?: number
  /** How many twigs lie along a card of leaves. */
  readonly twigs?: number
}

export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
]
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const unit = (a: Vec): Vec => scale(a, 1 / (Math.hypot(...a) || 1))

export interface Mesh {
  readonly vertices: Uint8Array
  readonly indices: Uint32Array
}

/** Collects triangles. Counter-clockwise faces point outward. */
export function builder() {
  let bytes = new ArrayBuffer(stride * 1024)
  let floats = new Float32Array(bytes)
  let shorts = new Int16Array(bytes)
  let words = new Uint16Array(bytes)
  let octets = new Uint8Array(bytes)
  let count = 0
  const indices: number[] = []
  const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255)

  function vertex(p: Vec, n: Vec, surface: Surface, uv: readonly [number, number] = [0, 0]) {
    if ((count + 1) * stride > bytes.byteLength) {
      const grown = new ArrayBuffer(bytes.byteLength * 2)
      new Uint8Array(grown).set(octets)
      bytes = grown
      floats = new Float32Array(bytes)
      shorts = new Int16Array(bytes)
      words = new Uint16Array(bytes)
      octets = new Uint8Array(bytes)
    }
    const { color, rough = 0.8, kind = Kind.plain, sway = 0, gives, open = 1, out, twigs = 1 } = surface
    const at = count * stride
    floats.set(p, at / 4)
    const [x, y, z] = unit(n)
    shorts.set([x * 32767, y * 32767, z * 32767, twigs - 1], at / 2 + 6)
    // Colours are stored with a square root so the dark ones keep their steps.
    // A full alpha stands for a leaf that no crown surrounds.
    octets.set([...color.map(c => byte(Math.sqrt(c))), out === undefined ? 255 : byte(out * 0.99)], at + 20)
    octets.set([byte(rough), byte(sway), byte(open), kind + (gives ? 8 : 0)], at + 24)
    words.set(uv.map(c => Math.round(Math.min(1, Math.max(0, c)) * 65535)), at / 2 + 14)
    return count++
  }
  const triangle = (a: number, b: number, c: number) => void indices.push(a, b, c)

  /** A grid of rows, each a ring or a strip of points. Normals follow the surface unless `normal` gives them. */
  function sheet(
    rows: readonly (readonly Vec[])[],
    surface: Surface | ((row: number, column: number) => Surface),
    options: { readonly closed?: boolean; readonly flip?: boolean; readonly normal?: (row: number, column: number) => Vec } = {}
  ) {
    const { closed = false, flip = false, normal } = options
    const width = rows[0]!.length
    const at = (r: number, c: number) =>
      rows[Math.min(rows.length - 1, Math.max(0, r))]![closed ? (c + width) % width : Math.min(width - 1, Math.max(0, c))]!
    const first = count
    rows.forEach((row, r) =>
      row.forEach((p, c) => {
        const n = normal?.(r, c) ?? cross(sub(at(r, c + 1), at(r, c - 1)), sub(at(r + 1, c), at(r - 1, c)))
        vertex(p, flip && !normal ? scale(n, -1) : n, typeof surface === "function" ? surface(r, c) : surface, [
          c / Math.max(1, width - 1),
          r / Math.max(1, rows.length - 1)
        ])
      })
    )
    for (let r = 0; r < rows.length - 1; r++) {
      for (let c = 0; c < (closed ? width : width - 1); c++) {
        const a = first + r * width + c
        const b = first + r * width + ((c + 1) % width)
        const [d, e] = [a + width, b + width]
        if (flip) indices.push(a, d, b, b, d, e)
        else indices.push(a, b, d, b, e, d)
      }
    }
  }

  function box(center: Vec, size: Vec, surface: Surface) {
    const [hx, hy, hz] = scale(size, 0.5)
    for (const axis of [0, 1, 2] as const) {
      for (const side of [-1, 1]) {
        const n = [0, 0, 0] as [number, number, number]
        n[axis] = side
        const u = [0, 0, 0] as [number, number, number]
        u[(axis + 1) % 3] = side
        const v = cross(n, u)
        const corner = (a: number, b: number): Vec => {
          const q = add(add(n, scale(u, a)), scale(v, b))
          return [center[0] + q[0] * hx!, center[1] + q[1] * hy!, center[2] + q[2] * hz!]
        }
        const [a, b, c, d] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)].map((p, i) =>
          vertex(p, n, surface, [i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0])
        )
        indices.push(a!, b!, c!, a!, c!, d!)
      }
    }
  }

  /** A round tube along a path. Give the radius for each point. */
  function tube(path: readonly Vec[], radius: (i: number) => number, sides: number, surface: Surface | ((row: number, column: number) => Surface)) {
    let side: Vec = Math.abs(unit(sub(path[1]!, path[0]!))[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
    const rows = path.map((p, i) => {
      const along = unit(sub(path[Math.min(path.length - 1, i + 1)]!, path[Math.max(0, i - 1)]!))
      side = unit(sub(side, scale(along, dot(side, along))))
      const up = cross(along, side)
      return Array.from({ length: sides }, (_, k): Vec => {
        const angle = (k / sides) * 2 * Math.PI
        return add(p, add(scale(side, Math.cos(angle) * radius(i)), scale(up, Math.sin(angle) * radius(i))))
      })
    })
    sheet(rows, surface, { closed: true })
  }

  /** A profile of [radius, height] turned around the Y axis. */
  function lathe(center: Vec, profile: readonly (readonly [number, number])[], sides: number, surface: Surface | ((row: number, column: number) => Surface)) {
    sheet(
      profile.map(([r, y]) =>
        Array.from({ length: sides }, (_, k): Vec => {
          const angle = (k / sides) * 2 * Math.PI
          return [center[0] + Math.cos(angle) * r, center[1] + y, center[2] - Math.sin(angle) * r]
        })
      ),
      surface,
      { closed: true }
    )
  }

  /** Add another mesh, turned around Y by `heading`, scaled and moved. */
  function place(mesh: Mesh, at: Vec, heading = 0, size = 1) {
    const [cos, sin] = [Math.cos(heading), Math.sin(heading)]
    const source = new DataView(mesh.vertices.buffer, mesh.vertices.byteOffset, mesh.vertices.byteLength)
    const first = count
    const read = (offset: number, get: (o: number) => number): Vec => [get(offset), get(offset + 1), get(offset + 2)]
    for (let at0 = 0; at0 < mesh.vertices.byteLength; at0 += stride) {
      const p = read(0, i => source.getFloat32(at0 + i * 4, true))
      const n = read(0, i => source.getInt16(at0 + 12 + i * 2, true))
      const turn = ([x, y, z]: Vec): Vec => [x * cos - z * sin, y, x * sin + z * cos]
      const id = vertex(add(at, scale(turn(p), size)), turn(n), { color: [0, 0, 0] })
      octets.set(mesh.vertices.subarray(at0 + 18, at0 + stride), id * stride + 18)
    }
    for (const i of mesh.indices) indices.push(first + i)
  }

  return {
    vertex, triangle, sheet, box, tube, lathe, place,
    get size() { return count },
    build: (): Mesh => ({ vertices: new Uint8Array(bytes.slice(0, count * stride)), indices: new Uint32Array(indices) })
  }
}

export function upload(kit: Toolkit, label: string, mesh: Mesh) {
  return {
    vertices: kit.vertices(label, mesh.vertices),
    indices: kit.indices(label, mesh.indices),
    count: mesh.indices.length
  }
}
export type Uploaded = ReturnType<typeof upload>
