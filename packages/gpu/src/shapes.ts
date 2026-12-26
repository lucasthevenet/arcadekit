import type { Three, Usual } from "./types.js"
import { mesh } from "./declare.js"

type Vector = readonly [number, number, number]
const three = (size: number | Three): Vector =>
  typeof size === "number" ? [size, size, size] : "x" in size ? [size.x, size.y, size.z] : size
const cross = ([a, b, c]: Vector, [x, y, z]: Vector): Vector => [b * z - c * y, c * x - a * z, a * y - b * x]

/** Sheets of squares. `corner` bends one, where `u` goes to the right and `v` down as seen from the front. */
function sheets(
  count: number, columns: number, rows: number,
  corner: (u: number, v: number, sheet: number) => { readonly position: readonly number[]; readonly normal: Vector }
) {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], indices: number[] = []
  for (let sheet = 0; sheet < count; sheet++) {
    const first = position.length / 3
    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column <= columns; column++) {
        const made = corner(column / columns, row / rows, sheet)
        position.push(...made.position)
        normal.push(...made.normal)
        uv.push(column / columns, row / rows)
        if (row === rows || column === columns) continue
        const a = first + row * (columns + 1) + column, b = a + columns + 1
        indices.push(a, b, b + 1, a, b + 1, a + 1)
      }
    }
  }
  const corners: Usual = { position: "vec3f", normal: "vec3f", uv: "vec2f" }
  return mesh(corners, {
    position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv),
    indices: new Uint32Array(indices)
  })
}

export function box(size: number | Three = 1) {
  const half = three(size).map(n => n / 2)
  return sheets(6, 1, 1, (u, v, side) => {
    const sign = side % 2 ? -1 : 1, axis = side >> 1
    const normal: Vector = [axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0]
    // An image stands upright on the four sides.
    const up: Vector = axis === 1 ? [0, 0, -sign] : [0, 1, 0], right = cross(up, normal)
    return { normal, position: half.map((n, i) => n * (normal[i]! + (2 * u - 1) * right[i]! + (1 - 2 * v) * up[i]!)) }
  })
}

export const ball = (radius = 0.5) => sheets(1, 24, 16, (u, v) => {
  const round = u * 2 * Math.PI, down = v * Math.PI
  const normal: Vector = [Math.sin(down) * Math.sin(round), Math.cos(down), Math.sin(down) * Math.cos(round)]
  return { normal, position: normal.map(n => n * radius) }
})

export function square(columns = 1, rows = 1) {
  if (!(columns >= 1 && rows >= 1)) throw new RangeError("A square has at least one column and one row")
  return sheets(1, columns, rows, (u, v) => ({ normal: [0, 0, 1], position: [u - 0.5, 0.5 - v, 0] }))
}
