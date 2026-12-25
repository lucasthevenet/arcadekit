import type { MeshData, Three, Usual } from "./types.js"
import type { MeshNode } from "./declare.js"
import { mesh } from "./declare.js"

const corners: Usual = { position: "vec3f", normal: "vec3f", uv: "vec2f" }
const three = (size: number | Three): readonly [number, number, number] =>
  typeof size === "number" ? [size, size, size] : Array.isArray(size) ? [size[0]!, size[1]!, size[2]!] : [size.x, size.y, size.z]

const made = (position: number[], normal: number[], uv: number[], indices: number[]): MeshNode =>
  mesh(corners, {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    uv: new Float32Array(uv),
    indices: new Uint32Array(indices)
  } satisfies MeshData<Usual>)

export function box(size: number | Three = 1): MeshNode {
  const [width, height, depth] = three(size).map(n => n / 2) as [number, number, number]
  const position: number[] = [], normal: number[] = [], uv: number[] = [], indices: number[] = []
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [1, -1]) {
      const out = [0, 0, 0]
      out[axis] = side
      const right = [0, 0, 0]
      right[(axis + 1) % 3] = side
      const up = [0, 0, 0]
      up[(axis + 2) % 3] = 1
      const first = position.length / 3
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const edge = [width, height, depth]
        for (let i = 0; i < 3; i++) position.push(edge[i]! * (out[i]! + u! * right[i]! + v! * up[i]!))
        normal.push(...out)
        uv.push(u! / 2 + 0.5, 0.5 - v! / 2)
      }
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
    }
  }
  return made(position, normal, uv, indices)
}

export function ball(radius = 0.5): MeshNode {
  const rings = 16, bands = 24
  const position: number[] = [], normal: number[] = [], uv: number[] = [], indices: number[] = []
  for (let ring = 0; ring <= rings; ring++) {
    const v = ring / rings, theta = v * Math.PI
    for (let band = 0; band <= bands; band++) {
      const u = band / bands, phi = u * Math.PI * 2
      const n = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)]
      normal.push(...n)
      position.push(n[0]! * radius, n[1]! * radius, n[2]! * radius)
      uv.push(u, v)
    }
  }
  for (let ring = 0; ring < rings; ring++) {
    for (let band = 0; band < bands; band++) {
      const a = ring * (bands + 1) + band, b = a + bands + 1
      indices.push(a, b + 1, b, a, a + 1, b + 1)
    }
  }
  return made(position, normal, uv, indices)
}

export function square(columns = 1, rows = 1): MeshNode {
  if (!(columns >= 1 && rows >= 1)) throw new RangeError("A square has at least one column and one row")
  const position: number[] = [], normal: number[] = [], uv: number[] = [], indices: number[] = []
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const u = column / columns, v = row / rows
      position.push(u - 0.5, 0.5 - v, 0)
      normal.push(0, 0, 1)
      uv.push(u, v)
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column, b = a + columns + 1
      indices.push(a, b, b + 1, a, b + 1, a + 1)
    }
  }
  return made(position, normal, uv, indices)
}
