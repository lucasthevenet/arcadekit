/** A square of a land: the heights at 32 by 32 corners of cells, in steps. Whoever has one never changes it. */
import { sha256 } from "../internal/secret.js"

/** Corners along one side of a tile. */
export const size = 32
/** Steps in a height as large as a cell. */
export const fine = 16384
/** Stands for a corner without a height. No height is this large. */
export const hole = 0x7fff_ffff

export class Tile {
  #digest: Int32Array | undefined
  constructor(readonly heights: Int32Array) {}
  /** Tiles with the same heights have the same one, on every machine. */
  get digest() {
    return this.#digest ??= sha256(this.heights).subarray(0, 4)
  }
}
export const sameTile = (a: Tile, b: Tile) => a === b || a.heights.every((height, i) => height === b.heights[i])
