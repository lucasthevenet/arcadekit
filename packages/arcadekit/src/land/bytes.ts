/**
 * A land as bytes. Each height is written as what it differs from the plane through the three corners before it. On hills
 * that is a small number, so a height takes about one and a half bytes instead of four.
 */
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { hole, size, Tile } from "./tile.js"
import { fits, type Grid, type Land, partsOf, tilesOf, Value, wrongWith } from "./value.js"

/** Why bytes are no land. */
export class InvalidLand extends Data.TaggedError("InvalidLand")<{ readonly reason: string }> {
  override get message() {
    return `InvalidLand: ${this.reason}`
  }
}

const format = 1
/** "LAND", the format, the cell, the first corner, and one less than the cells along x and along z. */
const head = 4 + 1 + 3 * 8 + 2 * 2, mark = 0x4c41_4e44
/** In place of the bits of a row: each of its heights is as expected. */
const even = 31

class Bits {
  private bytes = new Uint8Array(4096)
  private at = 0
  private free = 8
  private grow(count: number) {
    if (this.at + count <= this.bytes.length) return
    const more = new Uint8Array(Math.max(this.bytes.length * 2, this.at + count))
    more.set(this.bytes)
    this.bytes = more
  }
  /** The lowest `count` bits of a whole number from 0 on, up to 32 of them. */
  write(value: number, count: number) {
    this.grow(5)
    while (count > 0) {
      const some = Math.min(count, this.free)
      count -= some
      this.free -= some
      this.bytes[this.at]! |= (value >>> count & (1 << some) - 1) << this.free
      if (this.free === 0) this.next()
    }
  }
  private next() {
    this.at++
    this.free = 8
  }
  /** As many ones, and a zero. */
  ones(count: number) {
    for (; count >= 16; count -= 16) this.write(0xffff, 16)
    this.write(2 ** (count + 1) - 2, count + 1)
  }
  done() {
    return this.bytes.slice(0, this.at + (this.free < 8 ? 1 : 0))
  }
}

const invalid = (reason: string) => new InvalidLand({ reason })

class Reader {
  private used = 0
  constructor(private readonly bytes: Uint8Array, public at: number, public tile: string) {}
  bit() {
    if (this.at >= this.bytes.length) throw invalid(`the bytes end within ${this.tile}`)
    const bit = this.bytes[this.at]! >> 7 - this.used & 1
    if (++this.used === 8) this.align()
    return bit
  }
  read(count: number) {
    let value = 0
    while (count-- > 0) value = value * 2 + this.bit()
    return value
  }
  ones() {
    let count = 0
    while (this.bit()) count++
    return count
  }
  /** Go to the next byte, unless this one is new. */
  align() {
    if (this.used === 0) return
    this.used = 0
    this.at++
  }
}

/** The height that the corners before this one lead to. `known` holds a guess in place of each hole. */
function expected(known: Float64Array, i: number, j: number, first: number) {
  const at = j * size + i
  if (j === 0) return i === 0 ? first : known[at - 1]!
  return i === 0 ? known[at - size]! : known[at - 1]! + known[at - size]! - known[at - size - 1]!
}
/** What stands in for a hole. It is the height of a neighbour, so it never leaves the range of heights. */
const guess = (known: Float64Array, i: number, j: number, first: number) =>
  i > 0 ? known[j * size + i - 1]! : j > 0 ? known[(j - 1) * size]! : first

/** Small numbers for small differences, up and down. */
const fold = (difference: number) => difference < 0 ? -2 * difference - 1 : 2 * difference
const unfold = (value: number) => value % 2 ? -(value + 1) / 2 : value / 2

/** How many low bits of each value to write as they are, so that a row gets short. */
function lowBits(row: readonly number[]) {
  let sum = 0
  for (const value of row) sum += value
  if (sum === 0) return even
  // The best is close to the bits of their average.
  let best = 0, least = Infinity
  while (best < even - 1 && 2 ** (best + 2) <= sum / row.length) best++
  for (let low = best; low < even; low++) {
    let bits = 0
    for (const value of row) bits += Math.floor(value / 2 ** low) + 1 + low
    if (bits >= least) break
    best = low
    least = bits
  }
  return best
}

function pack({ heights }: Tile, to: Bits) {
  const known = new Float64Array(size * size), first = heights.find(height => height !== hole) ?? 0
  to.write(first >>> 0, 32)
  let holes = 0
  for (let j = 0; j < size; j++) {
    const row: number[] = []
    let here = 0
    for (let i = 0; i < size; i++) {
      const at = j * size + i, height = heights[at]!
      if (height === hole) {
        here |= 1 << i
        known[at] = guess(known, i, j, first)
      } else {
        row.push(fold(height - expected(known, i, j, first)))
        known[at] = height
      }
    }
    // The holes of a row are mostly where they were in the row before.
    to.write(Number(here !== holes), 1)
    if (here !== holes) to.write(here >>> 0, 32)
    holes = here
    if (row.length === 0) continue
    const low = lowBits(row)
    to.write(low, 5)
    if (low === even) continue
    for (const value of row) {
      to.ones(Math.floor(value / 2 ** low))
      to.write(value % 2 ** low, low)
    }
  }
}

/** A tile with so many corners of the land along x and along z. The others are holes. */
function unpack(from: Reader, right: number, low: number): Tile {
  const known = new Float64Array(size * size), heights = new Int32Array(size * size).fill(hole), first = from.read(32) | 0
  let holes = 0
  for (let j = 0; j < size; j++) {
    if (from.bit()) holes = from.read(32) | 0
    // The bits of a row are there only if it has a height.
    const kept = holes === -1 ? even : from.read(5)
    for (let i = 0; i < size; i++) {
      const at = j * size + i
      if (holes >>> i & 1) {
        known[at] = guess(known, i, j, first)
        continue
      }
      const value = kept === even ? 0 : from.ones() * 2 ** kept + from.read(kept), height = expected(known, i, j, first) + unfold(value)
      if (!fits(height) || i >= right || j >= low) throw invalid(`${from.tile} is damaged`)
      heights[at] = known[at] = height
    }
  }
  return new Tile(heights)
}

/** The bytes of one tile. Tiles with the same heights have the same ones. */
export function packed(tile: Tile): Uint8Array {
  const bits = new Bits()
  pack(tile, bits)
  return bits.done()
}
/** The tile that such bytes stand for. Throws `InvalidLand` when there is none. */
export function unpacked(bytes: Uint8Array): Tile {
  const from = new Reader(bytes, 0, "the tile"), tile = unpack(from, size, size)
  from.align()
  if (from.at < bytes.length) throw invalid(`${bytes.length - from.at} bytes are left after the tile`)
  return tile
}

/**
 * A land as bytes, for a file or a database. `decode` gives a land with the same name.
 *
 * @since 1.0.0-alpha.3
 */
export function encode(land: Land): Uint8Array<ArrayBuffer> {
  const { grid: { cell, x0, z0, wide, deep }, tiles } = partsOf(land), start = new DataView(new ArrayBuffer(head))
  start.setUint32(0, mark)
  start.setUint8(4, format)
  ;[cell, x0, z0].forEach((value, i) => start.setFloat64(5 + i * 8, value))
  ;[wide, deep].forEach((value, i) => start.setUint16(29 + i * 2, value - 1))
  const all = tiles.map(packed), bytes = new Uint8Array(all.reduce((sum, { length }) => sum + length, head))
  bytes.set(new Uint8Array(start.buffer))
  let at = head
  for (const tile of all) {
    bytes.set(tile, at)
    at += tile.length
  }
  return bytes
}

function read(bytes: Uint8Array): Land {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < head || view.getUint32(0) !== mark) throw invalid("these bytes are not a land")
  if (bytes[4] !== format) throw invalid(`these bytes have format ${bytes[4]}, and this arcadekit reads format ${format}`)
  const number = (i: number) => view.getFloat64(5 + i * 8) + 0, cells = (i: number) => view.getUint16(29 + i * 2) + 1
  const grid: Grid = { cell: number(0), x0: number(1), z0: number(2), wide: cells(0), deep: cells(1) }, { wide, deep } = grid
  if (wrongWith(grid)) throw invalid("these bytes are not a land")
  const across = tilesOf(wide), along = tilesOf(deep), tiles: Tile[] = [], from = new Reader(bytes, head, "")
  // A tile gets its room when its bytes come, so a few bytes that promise a large land take nothing.
  for (let b = 0; b < along; b++) for (let a = 0; a < across; a++) {
    from.tile = `tile ${tiles.length + 1} of ${across * along}`
    tiles.push(unpack(from, wide + 1 - a * size, deep + 1 - b * size))
    from.align()
  }
  if (from.at < bytes.length) throw invalid(`${bytes.length - from.at} bytes are left after the last tile`)
  return new Value(grid, tiles)
}

/**
 * The land of these bytes. It fails with `InvalidLand` if they are damaged, so they can come from a player.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Land } from "arcadekit/land"
 *
 * const field = Land.make({ width: 64, depth: 64, height: () => 0 })
 * const again = Effect.map(Land.decode(Land.encode(field)), land => land.name === field.name) // true
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export const decode = (bytes: Uint8Array): Effect.Effect<Land, InvalidLand> => Effect.suspend(() => {
  try {
    return Effect.succeed(read(bytes))
  } catch (cause) {
    if (cause instanceof InvalidLand) return Effect.fail(cause)
    throw cause
  }
})
