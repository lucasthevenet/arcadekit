/** All land of a match as one ground, which bodies stand on and handlers ask. */
import { type Geometry, geometryFor, key, namingTiles } from "../internal/geometry.js"
import type { State } from "../internal/node/cell.js"
import type { Hidden } from "../internal/node/known.js"
import type { Area } from "../internal/node/missing.js"
import { type Live, pathOf, type Tree } from "../internal/node/tree.js"
import type { Vec3 } from "../math/Vec3.js"
import type * as Physics from "../physics/Physics.js"
import { type Changed, type Complete, read, readAll, write, writeAll } from "./text.js"
import { fine, hole, size, type Tile } from "./tile.js"
import { differing, type Flat, type Ground as Found, type Hole, type Land, type Outside, partsOf, placeAt, squareOf, tilesOf } from "./value.js"

/** How the land of one node behaves. */
export interface Surface {
  readonly friction: number
  readonly restitution: number
  readonly groups: number
}
interface Own extends Surface {
  /** The land that `make` gave. A match changes it, and a save has what differs. */
  readonly first: Land
}
/** What a node of `Land.add` keeps for the ground. */
export interface Part extends Own {
  /** The land of now. */
  readonly cell: State<Land> & { readonly at: number }
  /** Who may know what has changed in a square of 32 by 32 cells. Without it everybody may. */
  readonly known?: ((square: { readonly min: Flat; readonly max: Flat }) => Hidden["who"]) | undefined
}
export const part = "Land"

interface Lying extends Physics.Piece {
  readonly land: Land
  readonly first: Land
}

/** Corners of a ground, from the first to the last one. */
interface Corners {
  readonly x: number
  readonly z: number
  readonly right: number
  readonly low: number
}

/** Cells that the land of one match may go over, along x and along z. */
const span = 16_000
/** How far from the origin it may be, in cells. A solver counts in 32 bits, and has 16 steps in a cell there. */
const reach = 2 ** 20
/** Corners along the field of a tile: one before it, its own, and two after. */
const corners = size + 3

/** The lowest and the highest corner of each tile of a land. Lands that share a tile share this too. */
const ranges = new WeakMap<object, readonly [low: number, high: number]>()
function rangeOf(tile: { readonly heights: Int32Array }) {
  const known = ranges.get(tile)
  if (known) return known
  let low = Infinity, high = -Infinity
  for (const height of tile.heights) if (height !== hole) {
    if (height < low) low = height
    if (height > high) high = height
  }
  const found = [low, high] as const
  ranges.set(tile, found)
  return found
}

const heightAt = (land: Land, i: number, j: number) => {
  const { grid, tiles } = partsOf(land)
  return tiles[(j >> 5) * tilesOf(grid.wide) + (i >> 5)]!.heights[(j & 31) * size + (i & 31)]!
}

/** The corners at which two tiles differ, in the smallest box. Its first corner is at 0, 0. */
function boxOf({ heights }: Tile, other: Tile): Corners {
  let x = size, z = size, right = -1, low = -1
  heights.forEach((height, spot) => {
    if (height === other.heights[spot]) return
    const i = spot % size, j = Math.floor(spot / size)
    x = Math.min(x, i)
    right = Math.max(right, i)
    z = Math.min(z, j)
    low = j
  })
  return { x, z, right, low }
}

/** The first corner of a tile of a piece. */
const cornerOf = ({ x, z, wide }: Lying, at: number) => ({ x: x + at % tilesOf(wide) * size, z: z + Math.floor(at / tilesOf(wide)) * size })
const whole = ({ x, z, wide, deep }: Lying): Corners => ({ x, z, right: x + wide, low: z + deep })
const samePlace = (a: Lying, b: Lying) => a.x === b.x && a.z === b.z && a.wide === b.wide && a.deep === b.deep
/** Every ground of a match is one of these. */
const piecesOf = (ground: Physics.Ground | undefined): readonly Lying[] => (ground as Ground | undefined)?.pieces ?? []

export class Ground implements Physics.Ground {
  readonly cell: number
  readonly origin: { readonly x: number; readonly z: number }
  constructor(readonly pieces: readonly Lying[]) {
    const { grid: { cell, x0, z0 } } = partsOf(pieces[0]!.land)
    this.cell = cell
    this.origin = Object.freeze({ x: (x0 - Math.floor(x0)) * cell, z: (z0 - Math.floor(z0)) * cell })
  }

  /**
   * Where another ground on the same corners has other heights: all of a piece that only one of them has, and a box in each
   * tile that differs. This follows from the two and not from how a machine came from one to the other. The land of another
   * node can have another surface, and `nodes` says whether that counts.
   */
  private differs(from: Physics.Ground | undefined, nodes: boolean): readonly Corners[] {
    if (from === this) return []
    const had = piecesOf(from), as = (one: Lying) => (other: Lying) =>
      samePlace(one, other) && (!nodes || one.entity.index === other.entity.index)
    return [...had.filter(one => !this.pieces.some(as(one))).map(whole), ...this.pieces.flatMap(piece => {
      const was = had.find(as(piece))
      if (!was) return whole(piece)
      const { tiles } = partsOf(piece.land), before = partsOf(was.land).tiles
      return differing(piece.land, was.land).map(at => {
        const box = boxOf(tiles[at]!, before[at]!), { x, z } = cornerOf(piece, at)
        return { x: x + box.x, z: z + box.z, right: x + box.right, low: z + box.low }
      })
    })]
  }

  changed(from?: Physics.Ground) {
    const all = new Map<string, readonly [i: number, j: number]>()
    // The field of a tile has corners of the tiles around it too.
    const first = (at: number) => Math.ceil((at - size - 1) / size), last = (at: number) => Math.floor((at + 1) / size)
    for (const { x, z, right, low } of this.differs(from, false)) {
      for (let j = first(z); j <= last(low); j++) for (let i = first(x); i <= last(right); i++) all.set(`${i},${j}`, [i, j])
    }
    return [...all.values()]
  }

  wakes(from?: Physics.Ground): readonly Physics.Area[] {
    const { cell, origin } = this, kin = from?.cell === cell && from.origin.x === origin.x && from.origin.z === origin.z ? from : undefined
    // A corner belongs to the cells on each side of it.
    return [...(kin ? [] : from?.wakes() ?? []), ...this.differs(kin, true).map(({ x, z, right, low }) => ({
      left: origin.x + (x - 1) * cell, near: origin.z + (z - 1) * cell, right: origin.x + (right + 1) * cell, far: origin.z + (low + 1) * cell
    }))]
  }

  range(i: number, j: number) {
    const x = i * size, z = j * size
    let low = Infinity, high = -Infinity
    for (const { land, ...one } of this.pieces) {
      if (x + size <= one.x || z + size <= one.z || x >= one.x + one.wide || z >= one.z + one.deep) continue
      const { tiles } = partsOf(land), across = tilesOf(one.wide)
      // The tiles of a land begin at its own first corner, so up to nine of them have corners of this one.
      const from = (at: number, first: number) => Math.max(0, at - first) >> 5
      const to = (at: number, first: number, cells: number) => Math.min(cells, at + size - first) >> 5
      for (let b = from(z, one.z); b <= to(z, one.z, one.deep); b++) for (let a = from(x, one.x); a <= to(x, one.x, one.wide); a++) {
        const [least, most] = rangeOf(tiles[b * across + a]!)
        low = Math.min(low, least)
        high = Math.max(high, most)
      }
    }
    return low > high ? undefined : [low / fine * this.cell, high / fine * this.cell] as const
  }

  heights(i: number, j: number) {
    const all = new Float32Array(corners * corners).fill(Infinity), x = i * size - 1, z = j * size - 1
    for (const { land, ...one } of this.pieces) {
      const right = Math.min(corners - 1, one.x + one.wide - x), low = Math.min(corners - 1, one.z + one.deep - z)
      for (let b = Math.max(0, one.z - z); b <= low; b++) for (let a = Math.max(0, one.x - x); a <= right; a++) {
        const height = heightAt(land, x + a - one.x, z + b - one.z)
        if (height !== hole) all[b * corners + a] = height / fine * this.cell
      }
    }
    return all
  }

  /** What is at a place. On the border of two pieces the one with ground counts. */
  place(x: number, z: number): Found | Hole | Outside {
    let found: Found | Hole | Outside | undefined
    for (const { land } of this.pieces) {
      const here = placeAt(land, x, z)
      if (here._tag === "Ground") return here
      if (!found || here._tag === "Hole") found = here
    }
    return found!
  }
}

/**
 * Refuse land that does not make one ground. The nodes are those of the pieces. `from` is a ground that was fine, so two
 * lands that were in it already are compared only in the tiles that are others now, and without `borders` not at all.
 */
function check({ cell, pieces }: Ground, nodes: readonly Live[], from: Ground | undefined, borders: boolean) {
  const path = (one: Lying) => pathOf(nodes[pieces.indexOf(one)]!), [first] = pieces as [Lying]
  for (const node of nodes) for (let at: Live | undefined = node; at; at = at.parent) {
    if (at.hidden.some(it => it.cell === undefined)) {
      throw new TypeError(`${pathOf(node)} is land that some players may not know, because of the Known.only of ${pathOf(at)}. ` +
        "Everybody in a match stands on the same land, so add it to a node that everybody knows")
    }
  }
  for (const [axis, side] of [["x", "wide"], ["z", "deep"]] as const) {
    const start = (one: Lying) => one.land.min[axis]
    for (const one of pieces) {
      if (one.land.cell !== cell) {
        throw new TypeError(`${path(one)} has cells of ${one.land.cell}, and ${path(first)} has ${cell}. All land of a match is one ground, so give both the same \`cell\``)
      }
      const { grid } = partsOf(one.land), own = grid[`${axis}0`], other = partsOf(first.land).grid[`${axis}0`]
      if (!Number.isInteger(own - other)) {
        throw new TypeError(`${path(one)} starts at ${axis} ${start(one)}, which is between two corners of ${path(first)}. Move it by a whole number of cells of ${cell}`)
      }
      if (Math.abs(one[axis]) > reach || Math.abs(one[axis] + one[side]) > reach) {
        throw new RangeError(`${path(one)} is at ${axis} ${start(one)}. Bodies can stand on land within ${reach} cells of the origin`)
      }
    }
    const from = Math.min(...pieces.map(one => one[axis])), to = Math.max(...pieces.map(one => one[axis] + one[side]))
    if (to - from > span) {
      const [low, high] = [Math.min(...pieces.map(start)), Math.max(...pieces.map(one => one.land.max[axis]))]
      throw new RangeError(`The land of this match goes from ${axis} ${low} to ${axis} ${high}. At most ${span} cells can be there at once`)
    }
  }
  /** Where each piece can have other heights than in `from`: its tiles that differ, or all of one that was not there. */
  const others = new Map(pieces.map(piece => {
    const was = from?.pieces.find(one => samePlace(one, piece))
    return [piece, was ? differing(piece.land, was.land).map(at => {
      const { x, z } = cornerOf(piece, at)
      return { x, z, right: x + size - 1, low: z + size - 1 }
    }) : [whole(piece)]] as const
  }))
  pieces.forEach((a, index) => {
    for (const b of pieces.slice(index + 1)) {
      const left = Math.max(a.x, b.x), right = Math.min(a.x + a.wide, b.x + b.wide), near = Math.max(a.z, b.z), far = Math.min(a.z + a.deep, b.z + b.deep)
      if (left > right || near > far) continue
      const { min: { x, z } } = a.land, at = (i: number, j: number) => ({ x: x + (i - a.x) * cell, z: z + (j - a.z) * cell })
      if (left < right && near < far) {
        const from = at(left, near), to = at(right, far)
        throw new TypeError(`${path(a)} and ${path(b)} both have land at x ${from.x} to ${to.x}, z ${from.z} to ${to.z}`)
      }
      if (!borders) continue
      // In order, so that the first corner that does not meet is named, whichever of the two has changed there.
      const parts = [...others.get(a)!, ...others.get(b)!].map(one => (
        { x: Math.max(left, one.x), z: Math.max(near, one.z), right: Math.min(right, one.right), low: Math.min(far, one.low) }
      )).sort((one, two) => one.z - two.z || one.x - two.x)
      for (const part of parts) for (let j = part.z; j <= part.low; j++) for (let i = part.x; i <= part.right; i++) {
        const one = heightAt(a.land, i - a.x, j - a.z), two = heightAt(b.land, i - b.x, j - b.z)
        if (one === two) continue
        const says = (height: number) => height === hole ? "has a hole" : `is ${height / fine * cell} high`, place = at(i, j)
        throw new TypeError(`${path(a)} and ${path(b)} meet at x ${place.x}, z ${place.z}, where one ${says(one)} and the other ${says(two)}. Give both the same border`)
      }
    }
  })
}

const lying = (node: number, land: Land, { first, friction, restitution, groups }: Own): Lying => {
  const { x0, z0, wide, deep } = partsOf(land).grid
  return Object.freeze({
    entity: Object.freeze({ index: node, generation: 1 }), land, first, x: Math.floor(x0), z: Math.floor(z0), wide, deep, friction, restitution, groups
  })
}
const samePieces = (a: readonly Lying[], b: readonly Lying[]) => a.length === b.length && a.every((one, i) => {
  const other = b[i]!
  return one.entity.index === other.entity.index && one.land === other.land && one.friction === other.friction &&
    one.restitution === other.restitution && one.groups === other.groups
})

/** The ground of each match as it was last asked for. */
const last = new WeakMap<Tree, Ground>()
/** The grounds that begin with a land. A rollback finds the ground of then, so that a solver does not make it again. */
const made = new WeakMap<Land, Ground[]>()
const kept = 64

/** The nodes with land, for as long as the tree has the same nodes. */
const known = new WeakMap<readonly Live[], readonly Live[]>()
export function landsOf(tree: Tree): readonly Live[] {
  const all = tree.nodes(), found = known.get(all)
  if (found) return found
  const lands = all.filter(node => node.parts.has(part)).sort((a, b) => a.seq - b.seq)
  // A node that is still being made can get its land after this.
  if (tree.making === 0) known.set(all, lands)
  return lands
}

/** All land of a match, or nothing when it has none. It is the same object for as long as the land is the same. */
export function groundOf(tree: Tree): Ground | undefined {
  const nodes = landsOf(tree)
  if (nodes.length === 0) return undefined
  const pieces = nodes.map(node => {
    const own = node.parts.get(part) as Part
    return lying(node.id, node.cells[own.cell.at] as Land, own)
  })
  const before = last.get(tree)
  if (before && samePieces(before.pieces, pieces)) return before
  // Only what `check` let through is in these two.
  const { land } = pieces[0]!, others = made.get(land) ?? [], found = others.find(one => samePieces(one.pieces, pieces))
  const ground = found ?? new Ground(pieces)
  // Whoever has a part of the game can know of a crater on one side of a border only.
  check(ground, nodes, found ?? before, !tree.part)
  if (!others.includes(ground)) made.set(land, [...others, ground].slice(-kept))
  last.set(tree, ground)
  return ground
}

/** Whether two grounds of one match are alike. A machine that loaded a save has other objects than the one that wrote it. */
export const same = (one: Physics.Ground | undefined, other: Physics.Ground | undefined): boolean => {
  const a = piecesOf(one), b = piecesOf(other)
  return one === other || a.length === b.length && a.every((piece, i) => alike(piece, b[i]!))
}
/** The land of a node lies where it was made, and always has the same surface. */
const alike = (a: Lying, b: Lying) => a.entity.index === b.entity.index && differing(a.land, b.land).length === 0

type Written = number | { readonly node: number; readonly land: Changed } | (Surface & { readonly node: number; readonly land: Complete })
/**
 * A ground that bodies stood on, for a save that is made after the land has changed: the number of each node that has the
 * same land still, what was different for one that has another land by now, and all of a land that is gone.
 */
export const save = (ground: Physics.Ground, now: Ground | undefined): readonly Written[] => piecesOf(ground).map(piece => {
  const { entity: { index: node }, land, friction, restitution, groups } = piece, found = now?.pieces.find(({ entity }) => entity.index === node)
  if (!found) return { node, land: writeAll(land), friction, restitution, groups }
  return alike(piece, found) ? node : { node, land: write(land, found.first) }
})
export const load = (written: readonly Written[], now: Ground | undefined): Ground => new Ground(written.map(one => {
  const node = typeof one === "number" ? one : one.node, found = now?.pieces.find(({ entity }) => entity.index === node)
  if (typeof one !== "number" && "friction" in one) {
    const land = readAll(one.land, `node ${node}`)
    return lying(node, land, { ...one, first: land })
  }
  if (!found) throw new TypeError(`The physics stood on the land of node ${node}, which is not in this save`)
  return typeof one === "number" ? found : lying(node, read(one.land, found.first, `node ${node}`), found)
}))

/** The tiles that a match has changed in the land of a node, each with its name and the box around it. Nothing for a node without land. */
export function changedIn(node: Live): readonly { readonly name: string; readonly min: Vec3; readonly max: Vec3 }[] | undefined {
  const own = node.parts.get(part) as Part | undefined
  if (!own) return undefined
  const land = node.last!.cells[own.cell.at] as Land, { tiles } = partsOf(land), all = differing(land, own.first)
  const names = namingTiles(all.map(at => tiles[at]!))[key]
  return all.map((at, n) => ({ name: names[n]!, ...boxOfTile(land, at) }))
}

/** Where nobody can say what the ground is without a tile. The ground between two tiles depends on both. */
export function areaOfTile(land: Land, at: number): Area {
  const { min, max } = squareOf(partsOf(land).grid, at), { cell } = land
  return { min: { x: min.x - cell, y: -Infinity, z: min.z - cell }, max: { x: max.x + cell, y: Infinity, z: max.z + cell } }
}

/** The tiles that differ between the land of a node in one tree and in another one, as geometry. */
export function tilesOver(now: Tree, before: Tree): readonly Geometry[] {
  return landsOf(now).flatMap(({ id, parts, cells }) => {
    const { at } = (parts.get(part) as Part).cell, land = cells[at] as Land, was = before.byId.get(id)?.cells[at] as Land | undefined
    return was === undefined || was === land ? [] : differing(land, was).map(tile => geometryFor(partsOf(land).tiles[tile]!))
  })
}

/** The box around the ground of a tile. One without ground is at every height. */
export function boxOfTile(land: Land, at: number): { readonly min: Vec3; readonly max: Vec3 } {
  const { grid, tiles } = partsOf(land), { min, max } = squareOf(grid, at), [low, high] = rangeOf(tiles[at]!)
  const [least, most] = low > high ? [high, low] : [low / fine * grid.cell, high / fine * grid.cell]
  return { min: { x: min.x, y: least, z: min.z }, max: { x: max.x, y: most, z: max.z } }
}
