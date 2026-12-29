import * as Base64 from "effect/encoding/Base64"
import * as Result from "effect/Result"
import type * as Vec3 from "../../math/Vec3.js"

/** A grid of heights as text. Each height is a whole number of steps, in 16 bits, so that a checkpoint stays small. */
export interface Packed {
  readonly cell: number
  readonly columns: number
  readonly rows: number
  readonly step: number
  readonly heights: string
}
/** The height of a corner in metres, or null for a hole. */
export type Height = (x: number, z: number, column: number, row: number) => number | null

const most = 1024
const highest = 32767, hole = -32768

/** The largest power of two that is no more than `n`. `Math.log2` may differ between engines, and this does not. */
function below(n: number) {
  let step = 1
  while (step > n) step /= 2
  while (step * 2 <= n) step *= 2
  return step
}
/** A 1024th of a cell, or as much more as it takes to count to the highest place. A power of two, so nothing is rounded twice. */
function stepFor(cell: number, top: number) {
  let step = below(cell) / 1024
  while (Math.round(top / step) > highest) step *= 2
  return step
}

/** Text of 16-bit numbers, the lower byte first. */
function encode(numbers: Int16Array) {
  const view = new DataView(new ArrayBuffer(numbers.length * 2))
  for (let i = 0; i < numbers.length; i++) view.setInt16(i * 2, numbers[i]!, true)
  return Base64.encode(new Uint8Array(view.buffer))
}
function decode(text: string, count: number) {
  const bytes = Result.getOrUndefined(Base64.decode(text))
  if (bytes?.byteLength !== count * 2) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), numbers = new Int16Array(count)
  for (let i = 0; i < count; i++) numbers[i] = view.getInt16(i * 2, true)
  return numbers
}

const oversize = (columns: number, rows: number) => columns > most || rows > most
  ? `A heightfield has at most ${most} cells along a side, and this one has ${columns} by ${rows}. Make the cells larger` : undefined

export function pack(cell: number, columns: number, rows: number, height: Height): Packed {
  const large = oversize(columns, rows)
  if (large) throw new TypeError(large)
  const given = new Float64Array((columns + 1) * (rows + 1)), limit = below(cell) * highest
  let top = 0, i = 0
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    const h = height((column - columns / 2) * cell, (row - rows / 2) * cell, column, row)
    if (h !== null && !Number.isFinite(h)) {
      throw new TypeError(`The height at column ${column}, row ${row} is ${h}. For a hole return null`)
    }
    if (h !== null && Math.abs(h) > limit) {
      throw new TypeError(`The height at column ${column}, row ${row} is ${h}, and with cells of ${cell} m it is at most ${limit}. Make the cells larger`)
    }
    given[i++] = h ?? NaN
    top = Math.max(top, Math.abs(h ?? 0))
  }
  const step = stepFor(cell, top)
  return { cell, columns, rows, step, heights: encode(Int16Array.from(given, h => Number.isNaN(h) ? hole : Math.round(h / step))) }
}

/** What is wrong with a grid. */
export function fault({ cell, columns, rows, step, heights }: Packed): string | undefined {
  const large = oversize(columns, rows)
  if (large) return large
  if (!Number.isFinite(Math.fround(cell * highest))) return `The heights of a heightfield with cells of ${cell} m do not fit 32 bits. Make the cells smaller`
  if (!(step > 0 && step <= cell) || below(step) !== step || step < stepFor(cell, 0)) return `A heightfield with cells of ${cell} m has no step of ${step} m. Make it with Shape.heightfield`
  const count = (columns + 1) * (rows + 1), numbers = decode(heights, count)
  if (!numbers) return `The heights are not the text of ${count} numbers. Make it with Shape.heightfield`
  return trianglesIn(numbers, columns, rows).next().done ? "The heightfield has no ground, because each of its cells has a hole at a corner" : undefined
}

const samples = new WeakMap<Packed, Int16Array>()
/** The numbers of a shape that was checked. */
function numbersOf(field: Packed) {
  let found = samples.get(field)
  if (!found) {
    const why = fault(field)
    if (why) throw new TypeError(why)
    samples.set(field, found = decode(field.heights, (field.columns + 1) * (field.rows + 1))!)
  }
  return found
}
/** The heights in metres, and NaN where there is no ground. */
export const heightsOf = (field: Packed) => Float32Array.from(numbersOf(field), n => n === hole ? NaN : n * field.step)

/** Three corners for each triangle, counterclockwise from above. Each cell is cut from (x, z + 1) to (x + 1, z). */
function* trianglesIn(numbers: Int16Array, columns: number, rows: number): Generator<readonly [number, number, number], void> {
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const a = row * (columns + 1) + column, b = a + columns + 1, c = b + 1, d = a + 1
    if (numbers[b] === hole || numbers[d] === hole) continue
    if (numbers[a] !== hole) yield [a, b, d]
    if (numbers[c] !== hole) yield [b, c, d]
  }
}
export function read(field: Packed) {
  const { cell, columns, rows, step } = field, numbers = numbersOf(field), vertices = new Float32Array(numbers.length * 3)
  for (let i = 0, row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++, i++) {
    vertices[i * 3] = (column - columns / 2) * cell
    vertices[i * 3 + 1] = numbers[i] === hole ? 0 : numbers[i]! * step
    vertices[i * 3 + 2] = (row - rows / 2) * cell
  }
  const triangles = new Uint32Array(columns * rows * 6)
  let at = 0
  for (const [a, b, c] of trianglesIn(numbers, columns, rows)) {
    triangles[at++] = a
    triangles[at++] = b
    triangles[at++] = c
  }
  return { vertices, triangles: at === triangles.length ? triangles : triangles.slice(0, at) }
}

/** The cells that reach a place on a side of the grid. A line between two cells belongs to both, as wide as `slack`. */
function* cellsAt(at: number, count: number, slack: number) {
  const cell = Math.floor(at)
  if (cell >= 0 && cell < count) yield cell
  if (at - cell <= slack && cell > 0 && cell <= count) yield cell - 1
  if (cell + 1 - at <= slack && cell + 1 >= 0 && cell + 1 < count) yield cell + 1
}
/** The height and the normal at a place, or nothing outside of the grid and in a hole. */
export function groundAt(field: Packed, x: number, z: number): { readonly height: number; readonly normal: Vec3.Vec3 } | undefined {
  const { cell, columns, rows, step } = field, u = x / cell + columns / 2, v = z / cell + rows / 2, numbers = numbersOf(field)
  // How far a place of 32 bits can be from the one that was meant, in cells.
  const slack = Math.max(columns, rows) * 2 ** -23
  for (const row of cellsAt(v, rows, slack)) for (const column of cellsAt(u, columns, slack)) {
    const a = row * (columns + 1) + column, b = numbers[a + columns + 1]!, d = numbers[a + 1]!, s = u - column, t = v - row
    if (b === hole || d === hole) continue
    // The cut belongs to both triangles.
    for (const [corner, reaches, from] of [[a, s + t <= 1 + 2 * slack, 0], [a + columns + 2, s + t >= 1 - 2 * slack, 1]] as const) {
      const other = numbers[corner]!
      if (!reaches || other === hole) continue
      // How many steps it goes up along x and along z in one cell.
      const alongX = from ? other - b : d - other, alongZ = from ? other - d : b - other
      const nx = -alongX * step / cell, nz = -alongZ * step / cell, length = Math.sqrt(nx * nx + 1 + nz * nz)
      return {
        height: (other + (s - from) * alongX + (t - from) * alongZ) * step, normal: { x: nx / length + 0, y: 1 / length, z: nz / length + 0 }
      }
    }
  }
  return undefined
}

/** The same grid with other heights. A height that comes back as it was stays the same number of steps, or half as many of twice the size. */
export function sculpt(field: Packed, change: (height: number | null, x: number, z: number, column: number, row: number) => number | null): Packed {
  const { cell, columns, rows, step } = field, numbers = numbersOf(field)
  return pack(cell, columns, rows, (x, z, column, row) => {
    const n = numbers[row * (columns + 1) + column]!
    return change(n === hole ? null : n * step, x, z, column, row)
  })
}
