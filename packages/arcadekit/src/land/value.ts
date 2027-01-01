import * as Equal from "effect/Equal"
import * as Hash from "effect/Hash"
import { sealed } from "../internal/data.js"
import { nameOf } from "../internal/secret.js"
import { atan2 } from "../math/angles.js"
import * as Vec3 from "../math/Vec3.js"
import { fine, hole, sameTile, size, Tile } from "./tile.js"

export interface Flat {
  readonly x: number
  readonly z: number
}

/** Heights on a square grid, in the coordinates of the world. It never changes: an edit gives another one. */
export interface Land {
  /** It follows from every height and from where they are. Two lands with the same name are the same land. */
  readonly name: string
  readonly min: Flat
  readonly max: Flat
  /** The side of a cell. */
  readonly cell: number
}

/**
 * The ground of a match as it is now, for a renderer. It is no {@link Land}, because a match digs in it and a machine can
 * lack a part of it. So only `Land.at` says what is at a place.
 */
export interface Shown {
  readonly "~arcadekit/Land/Shown": true
}

/** The most cells of a land along x and along z. */
const most = 4096
/** The farthest that a land may begin from the origin, in cells. A `number` still has steps of a millionth of a cell there. */
const far = 2 ** 32

/** Where a land is. Its corners are at `(x0 + i) * cell`, so two lands that share a corner get the same number for it. */
export interface Grid {
  readonly cell: number
  readonly x0: number
  readonly z0: number
  /** How many cells there are along x and along z. There is one corner more than that. */
  readonly wide: number
  readonly deep: number
}
/** Tiles along x, or along z. The last one begins with the corners on the far border. */
export const tilesOf = (cells: number) => Math.floor(cells / size) + 1
/** The square of the ground that belongs to a tile, from its first corner to the first one of the next. */
export function squareOf({ cell, x0, z0, wide, deep }: Grid, tile: number): { readonly min: Flat; readonly max: Flat } {
  const i = tile % tilesOf(wide) * size, j = Math.floor(tile / tilesOf(wide)) * size
  return {
    min: { x: (x0 + i) * cell, z: (z0 + j) * cell },
    max: { x: (x0 + Math.min(i + size, wide)) * cell, z: (z0 + Math.min(j + size, deep)) * cell }
  }
}

/** The bits of numbers, as `nameOf` takes them. */
function words(...values: number[]) {
  const view = new DataView(new ArrayBuffer(values.length * 8))
  values.forEach((value, i) => view.setFloat64(i * 8, value))
  return Int32Array.from({ length: values.length * 2 }, (_, i) => view.getInt32(i * 4))
}

export class Value implements Land, Equal.Equal {
  declare readonly name: string
  readonly min: Flat
  readonly max: Flat
  readonly cell: number
  // Private, because a state refuses each typed array that it can reach.
  readonly #grid: Grid
  readonly #tiles: readonly Tile[]
  #name: string | undefined

  constructor(grid: Grid, tiles: readonly Tile[]) {
    const { cell, x0, z0, wide, deep } = grid
    this.#grid = grid
    this.#tiles = tiles
    this.min = Object.freeze({ x: x0 * cell, z: z0 * cell })
    this.max = Object.freeze({ x: (x0 + wide) * cell, z: (z0 + deep) * cell })
    this.cell = cell
    // A property of its own, so whatever compares two lands field by field sees that their heights differ.
    Object.defineProperty(this, "name", { enumerable: true, get: () => this.#name ??= named(grid, tiles) })
    // Whoever walks through its fields asks for the name, and that takes every height.
    sealed(this)
  }
  // The names would say the same, but a name takes every height.
  [Equal.symbol](that: unknown) { return that instanceof Value && sameGrid(this.#grid, that.#grid) && differing(this, that).length === 0 }
  [Hash.symbol]() { return Hash.array(placeOf(this.#grid)) }
  static grid(land: Value) { return land.#grid }
  static tiles(land: Value) { return land.#tiles }
}

const placeOf = ({ cell, x0, z0, wide, deep }: Grid) => [cell, x0, z0, wide, deep] as const
const sameGrid = (a: Grid, b: Grid) => {
  const other = placeOf(b)
  return placeOf(a).every((one, i) => one === other[i])
}

/** The name of a land. A tile is worked out once, however many lands share it. */
function named(grid: Grid, tiles: readonly Tile[]) {
  const place = words(...placeOf(grid)), all = new Int32Array(place.length + tiles.length * 4)
  all.set(place)
  tiles.forEach((tile, i) => all.set(tile.digest, place.length + i * 4))
  return nameOf(all)
}

/** What is in a land. */
export function partsOf(land: Land) {
  if (!(land instanceof Value)) throw new TypeError("Expected a land from `Land.make`, `Land.image`, `Land.edit` or `Land.decode`")
  return { grid: Value.grid(land), tiles: Value.tiles(land) }
}

/** What `differing` found, because everybody who follows a crater asks for the same two lands. */
const asked = new WeakMap<Land, WeakMap<Land, readonly number[]>>()
/** The numbers of the tiles that differ between two lands on one grid, ascending. Neither has to be the one of `make`. */
export function differing(land: Land, other: Land): readonly number[] {
  if (land === other) return []
  const known = asked.get(land) ?? new WeakMap<Land, readonly number[]>(), before = known.get(other)
  if (before) return before
  const { tiles } = partsOf(land), others = partsOf(other).tiles, found: number[] = []
  for (let i = 0; i < tiles.length; i++) if (!sameTile(tiles[i]!, others[i]!)) found.push(i)
  asked.set(land, known.set(other, found))
  return found
}

const wrongCell = "Expected `cell` to be a finite distance above 0"
/** Every place and every height of a land with such cells is a finite number. */
const usable = (cell: number) => cell > 0 && Number.isFinite(cell * 2 * far)
export function checkCell(cell: number) {
  if (!usable(cell)) throw new RangeError(wrongCell)
}
export function checkMiddle({ x, z }: Flat) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError("Expected `at` to have finite `x` and `z`")
}

/** What is wrong with a grid, if anything. */
export function wrongWith({ cell, x0, z0, wide, deep }: Grid): string | undefined {
  if (!usable(cell)) return wrongCell
  for (const [axis, count] of [["x", wide], ["z", deep]] as const) {
    if (!Number.isInteger(count) || count < 1 || count > most) return `Expected 1 to ${most} cells along ${axis}, found ${count}`
  }
  for (const first of [x0, z0]) {
    if (!(Math.abs(first) <= far)) return `Expected a land within ${far} cells of the origin`
  }
  return undefined
}

/** A grid of so many cells around a place. */
export function gridAround(middle: Flat, cell: number, wide: number, deep: number): Grid {
  // 0.3 / 0.1 is a little less than 3. Without rounding, the corners of two lands side by side are not quite the same.
  const first = (at: number, cells: number) => Math.round((at / cell - cells / 2) * fine) / fine + 0
  const grid = { cell, x0: first(middle.x, wide), z0: first(middle.z, deep), wide, deep }, wrong = wrongWith(grid)
  if (wrong) throw new RangeError(wrong)
  return grid
}

/** Whether a height in steps is one that a land can have. */
export const fits = (steps: number) => Math.abs(steps) < hole

/** A height that a game gave, in steps. `where` says which one it was, if it is none. */
function stepsOf(height: number | undefined, cell: number, where: (gave: string) => string): number {
  if (height === undefined) return hole
  const steps = Math.round(height / cell * fine)
  if (fits(steps)) return steps
  const gave = where(`gave ${height} at`)
  if (!Number.isFinite(height)) throw new TypeError(`${gave}. Give a height, or \`undefined\` for a hole`)
  throw new RangeError(`${gave}. With a \`cell\` of ${cell}, a height is less than ${hole / fine * cell} from 0`)
}

/** A land with the height that `at` gives for each corner, in steps. */
export function fill(grid: Grid, at: (i: number, j: number) => number): Land {
  const { wide, deep } = grid, across = tilesOf(wide), along = tilesOf(deep), tiles: Tile[] = []
  for (let b = 0; b < along; b++) for (let a = 0; a < across; a++) {
    const heights = new Int32Array(size * size).fill(hole), right = Math.min(size, wide + 1 - a * size), low = Math.min(size, deep + 1 - b * size)
    for (let j = 0; j < low; j++) for (let i = 0; i < right; i++) heights[j * size + i] = at(a * size + i, b * size + j)
    tiles.push(new Tile(heights))
  }
  return new Value(grid, tiles)
}

export interface Calculated {
  /** How long it is along x. This is a whole number of cells, up to 4096. */
  readonly width: number
  /** How long it is along z. This is a whole number of cells, up to 4096. */
  readonly depth: number
  /** The middle of the land. The origin without it. */
  readonly at?: Flat
  /** The side of a cell, 1 by default. */
  readonly cell?: number
  /**
   * The height at a place of the world, or `undefined` for a hole. It is asked once for each corner of the cells. Use
   * `arcadekit/math` in it and not `Math.sin`, so that every machine gets the same land.
   */
  readonly height: (x: number, z: number) => number | undefined
}

/**
 * Calculate a land. Between the corners of its cells the ground is made of flat triangles.
 *
 * @example
 * ```ts
 * import { Land } from "arcadekit/land"
 * import { Noise } from "arcadekit/math"
 *
 * const rolling: Noise.Pattern = { size: 90, octaves: 4 }
 * const hills = Land.make({ width: 512, depth: 512, height: (x, z) => 14 * Noise.simplex(7, rolling, x, z) })
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export function make({ width, depth, at = { x: 0, z: 0 }, cell = 1, height }: Calculated): Land {
  checkCell(cell)
  checkMiddle(at)
  const cells = (name: string, length: number) => {
    const count = Math.round(length / cell)
    if (Math.abs(count * cell - length) <= 1e-9 * Math.abs(length)) return count
    throw new RangeError(`Expected \`${name}\` to be a whole number of cells of ${cell}, found ${length}`)
  }
  const grid = gridAround(at, cell, cells("width", width), cells("depth", depth)), { x0, z0 } = grid
  return fill(grid, (i, j) => {
    const x = (x0 + i) * cell, z = (z0 + j) * cell
    return stepsOf(height(x, z), cell, gave => `\`height\` ${gave} x ${x}, z ${z}`)
  })
}

const heightOf = (steps: number, cell: number) => steps / fine * cell

export interface Ground {
  readonly _tag: "Ground"
  readonly height: number
  /** The way up from the ground, with a length of 1. */
  readonly normal: Vec3.Vec3
  /** The angle to the level, in radians, as `maxSlope` of `slide` takes it. */
  readonly slope: number
}
export interface Hole {
  readonly _tag: "Hole"
}
export interface Outside {
  readonly _tag: "Outside"
}
const nothing: Hole = Object.freeze({ _tag: "Hole" }), beside: Outside = Object.freeze({ _tag: "Outside" })

/** Which cell a place is in, and how far into it from 0 to 1. The far border belongs to the last cell. */
function cellAt(at: number, cell: number, first: number, count: number): readonly [index: number, into: number] {
  const corner = (i: number) => (first + i) * cell
  if (at >= corner(count)) return [count - 1, 1]
  let i = Math.floor(at / cell - first)
  // The division rounds. The corners themselves say on which side of them a place is.
  if (corner(i) > at) i--
  else if (corner(i + 1) <= at) i++
  return [i, Math.min((at - corner(i)) / cell, 1)]
}

/**
 * What is at a place of a land: ground with its height, a hole, or nothing because the place is outside.
 *
 * @example
 * ```ts
 * import { Land } from "arcadekit/land"
 *
 * const ramp = Land.make({ width: 64, depth: 64, height: x => x / 2 })
 * const place = Land.placeAt(ramp, 10, 3)
 * if (place._tag === "Ground") console.log(place.height) // 5
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export function placeAt(land: Land, x: number, z: number): Ground | Hole | Outside {
  const { grid: { cell, x0, z0, wide, deep }, tiles } = partsOf(land), { min, max } = land
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError(`Expected x and z to be finite, found ${x}, ${z}`)
  if (x < min.x || z < min.z || x > max.x || z > max.z) return beside
  const [i, s] = cellAt(x, cell, x0, wide), [j, t] = cellAt(z, cell, z0, deep), across = tilesOf(wide)
  const corner = (i: number, j: number) => tiles[(j >> 5) * across + (i >> 5)]!.heights[(j & 31) * size + (i & 31)]!
  // A cell is two triangles that meet from its first corner to the opposite one.
  const a = corner(i, j), b = s > t ? corner(i + 1, j) : corner(i, j + 1), c = corner(i + 1, j + 1)
  if (a === hole || b === hole || c === hole) return nothing
  const [dx, dz] = s > t ? [b - a, c - b] : [c - b, b - a], alongX = dx / fine, alongZ = dz / fine
  const steep = Math.sqrt(alongX * alongX + alongZ * alongZ), up = Math.sqrt(1 + steep * steep)
  return Object.freeze({
    _tag: "Ground", height: heightOf(a + dx * s + dz * t, cell), normal: Vec3.make(-alongX / up, 1 / up, -alongZ / up), slope: atan2(steep, 1)
  })
}

export interface Circle extends Flat {
  readonly radius: number
}
/** The new height of a corner, from the one it has and from where it is. */
export type Height = (now: number | undefined, at: Flat & { readonly distance: number }) => number | undefined

/** The new heights of each tile that an edit changes, by its number. `call` is who asked for it. */
function edited(land: Land, { x, z, radius }: Circle, height: Height, call: string): ReadonlyMap<number, Int32Array> {
  const { grid: { cell, x0, z0, wide, deep }, tiles } = partsOf(land), across = tilesOf(wide)
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError(`Expected x and z to be finite, found ${x}, ${z}`)
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError(`Expected \`radius\` to be a finite distance of at least 0, found ${radius}`)
  const changed = new Map<number, Int32Array>()
  // The distance decides, so these may take in a corner too many.
  const from = (middle: number, first: number) => Math.max(0, Math.floor((middle - radius) / cell - first))
  const to = (middle: number, first: number, last: number) => Math.min(last, Math.ceil((middle + radius) / cell - first))
  const left = from(x, x0), right = to(x, x0, wide), low = to(z, z0, deep)
  for (let j = from(z, z0); j <= low; j++) for (let i = left; i <= right; i++) {
    const at = { x: (x0 + i) * cell, z: (z0 + j) * cell }, dx = at.x - x, dz = at.z - z, distance = Math.sqrt(dx * dx + dz * dz)
    if (distance > radius) continue
    const index = (j >> 5) * across + (i >> 5), spot = (j & 31) * size + (i & 31), was = tiles[index]!.heights[spot]!
    const now = was === hole ? undefined : heightOf(was, cell)
    const steps = stepsOf(height(now, { ...at, distance }), cell, gave =>
      `\`${call}\` ${gave} x ${at.x}, z ${at.z}, ${now === undefined ? "in a hole" : `where the land was ${now} high`}`)
    if (steps === was) continue
    let own = changed.get(index)
    if (!own) changed.set(index, own = tiles[index]!.heights.slice())
    own[spot] = steps
  }
  return changed
}
function withTiles(land: Land, changed: ReadonlyMap<number, Int32Array>): Land {
  if (changed.size === 0) return land
  const { grid, tiles } = partsOf(land), all = tiles.slice()
  for (const [i, heights] of changed) all[i] = new Tile(heights)
  return new Value(grid, all)
}

/** The last lands that were mixed for one. A link that lacks many tiles gets another one in each tick. */
const mixes = new WeakMap<Land, readonly Land[]>(), keptMixes = 16
/** A land with these tiles of another one on the same grid. Links that lack the same tiles get the same land. */
export function mixed(land: Land, other: Land, at: Iterable<number>): Land {
  const { grid, tiles } = partsOf(land), all = tiles.slice(), others = partsOf(other).tiles, made = mixes.get(land) ?? []
  for (const i of at) all[i] = others[i]!
  const found = made.find(one => partsOf(one).tiles.every((tile, i) => tile === all[i]))
  if (found) return found
  const mix = new Value(grid, all)
  mixes.set(land, [...made, mix].slice(-keptMixes))
  return mix
}

/**
 * Another land, in which each corner of cells in a circle has the height that `height` gives. It gets the height there is,
 * or `undefined` in a hole, and can return `undefined` to dig one. The first land stays as it is, and is returned if
 * nothing changes. A circle may lie partly or wholly outside.
 *
 * @example
 * ```ts
 * import { Land } from "arcadekit/land"
 *
 * const field = Land.make({ width: 64, depth: 64, height: () => 0 })
 * const pond = Land.edit(field, { x: 8, z: 0, radius: 6 }, (now, { distance }) =>
 *   now === undefined ? now : now - 2 * (1 - distance / 6))
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export function edit(land: Land, circle: Circle, height: Height): Land {
  return withTiles(land, edited(land, circle, height, "Land.edit"))
}

/** What a match made of a land. These do not keep a land alive, or a match would never forget one. */
const results = new WeakMap<Land, readonly WeakRef<Land>[]>()
/** How many of them, for a tick that ran with other guesses in between. */
const few = 8
/**
 * The same for a match. A tick that runs again gets the land that it made the first time, so whoever made something of that
 * land finds it again.
 */
export function change(land: Land, circle: Circle, height: Height): Land {
  const changed = edited(land, circle, height, "Land.change"), known = results.get(land) ?? [], now = withTiles(land, changed)
  if (now === land) return land
  for (const one of known) {
    const before = one.deref()
    if (before && differing(before, now).length === 0) return before
  }
  results.set(land, [...known, new WeakRef(now)].slice(-few))
  return now
}
