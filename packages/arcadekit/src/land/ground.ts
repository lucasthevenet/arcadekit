/** All land of a match as one ground, which bodies stand on and handlers ask. */
import * as Effect from "effect/Effect"
import { type Live, pathOf, type Tree } from "../internal/node/tree.js"
import type * as Physics from "../physics/Physics.js"
import { decode, encode } from "./bytes.js"
import { fine, hole, size } from "./tile.js"
import { type Ground as Found, type Hole, type Land, type Outside, partsOf, placeAt, tilesOf } from "./value.js"

/** How the land of one node behaves. */
export interface Surface {
  readonly friction: number
  readonly restitution: number
  readonly groups: number
}
/** What a node of `Land.add` keeps for the ground. The cell holds its land. */
export interface Part extends Surface {
  readonly at: number
}
export const part = "Land"

interface Lying extends Physics.Piece {
  readonly land: Land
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

export class Ground implements Physics.Ground {
  readonly cell: number
  readonly origin: { readonly x: number; readonly z: number }
  constructor(readonly pieces: readonly Lying[]) {
    const { grid: { cell, x0, z0 } } = partsOf(pieces[0]!.land)
    this.cell = cell
    this.origin = Object.freeze({ x: (x0 - Math.floor(x0)) * cell, z: (z0 - Math.floor(z0)) * cell })
  }

  changed(from?: Physics.Ground) {
    const had = (from as Ground | undefined)?.pieces ?? [], all = new Map<string, readonly [i: number, j: number]>()
    const as = (one: Lying) => (other: Lying) => one.x === other.x && one.z === other.z && one.land.name === other.land.name
    for (const { x, z, wide, deep } of [...had.filter(one => !this.pieces.some(as(one))), ...this.pieces.filter(one => !had.some(as(one)))]) {
      // The field of a tile has corners of the tiles around it too.
      const first = (at: number) => Math.ceil((at - size - 1) / size), last = (at: number) => Math.floor((at + 1) / size)
      for (let j = first(z); j <= last(z + deep); j++) for (let i = first(x); i <= last(x + wide); i++) all.set(`${i},${j}`, [i, j])
    }
    return [...all.values()]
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

/** Refuse land that does not make one ground. The nodes are those of the pieces. */
function check({ cell, pieces }: Ground, nodes: readonly Live[]) {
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
  pieces.forEach((a, index) => {
    for (const b of pieces.slice(index + 1)) {
      const left = Math.max(a.x, b.x), right = Math.min(a.x + a.wide, b.x + b.wide), near = Math.max(a.z, b.z), far = Math.min(a.z + a.deep, b.z + b.deep)
      if (left > right || near > far) continue
      const { min: { x, z } } = a.land, at = (i: number, j: number) => ({ x: x + (i - a.x) * cell, z: z + (j - a.z) * cell })
      if (left < right && near < far) {
        const from = at(left, near), to = at(right, far)
        throw new TypeError(`${path(a)} and ${path(b)} both have land at x ${from.x} to ${to.x}, z ${from.z} to ${to.z}`)
      }
      for (let j = near; j <= far; j++) for (let i = left; i <= right; i++) {
        const one = heightAt(a.land, i - a.x, j - a.z), two = heightAt(b.land, i - b.x, j - b.z)
        if (one === two) continue
        const says = (height: number) => height === hole ? "has a hole" : `is ${height / fine * cell} high`, place = at(i, j)
        throw new TypeError(`${path(a)} and ${path(b)} meet at x ${place.x}, z ${place.z}, where one ${says(one)} and the other ${says(two)}. Give both the same border`)
      }
    }
  })
}

const lying = (node: number, land: Land, { friction, restitution, groups }: Surface): Lying => {
  const { x0, z0, wide, deep } = partsOf(land).grid
  return Object.freeze({
    entity: Object.freeze({ index: node, generation: 1 }), land, x: Math.floor(x0), z: Math.floor(z0), wide, deep, friction, restitution, groups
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
function landsOf(tree: Tree): readonly Live[] {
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
    return lying(node.id, node.cells[own.at] as Land, own)
  })
  const before = last.get(tree)
  if (before && samePieces(before.pieces, pieces)) return before
  const { land } = pieces[0]!, others = made.get(land) ?? []
  const ground = others.find(one => samePieces(one.pieces, pieces)) ?? new Ground(pieces)
  check(ground, nodes)
  if (!others.includes(ground)) made.set(land, [...others, ground].slice(-kept))
  last.set(tree, ground)
  return ground
}

type Written = number | (Surface & { readonly node: number; readonly land: string })
const text = (bytes: Uint8Array) => {
  let all = ""
  for (let at = 0; at < bytes.length; at += 0x8000) all += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(all)
}
/**
 * A ground that bodies stood on, for a save that is made after the land has changed: the number of each node whose land is
 * still there, and all of what is not.
 */
export const save = (ground: Physics.Ground, now: Ground | undefined): readonly Written[] => (ground as Ground).pieces.map(piece => {
  if (now?.pieces.some(one => samePieces([one], [piece]))) return piece.entity.index
  const { entity: { index }, land, friction, restitution, groups } = piece
  return { node: index, land: text(encode(land)), friction, restitution, groups }
})
export const load = (written: readonly Written[], now: Ground | undefined): Ground => new Ground(written.map(one => {
  if (typeof one !== "number") return lying(one.node, Effect.runSync(decode(Uint8Array.from(atob(one.land), letter => letter.charCodeAt(0)))), one)
  const found = now?.pieces.find(({ entity }) => entity.index === one)
  if (!found) throw new TypeError(`The physics stood on the land of node ${one}, which is not in this save`)
  return found
}))
