import { fine, hole, size } from "./tile.js"
import { type Land, partsOf, type Shown, tilesOf } from "./value.js"

/** The corners of a land, for whoever draws it. */
export interface LandCorners {
  readonly cell: number
  /** Where the first corner is. */
  readonly x: number
  readonly z: number
  /** How many cells there are along x and along z. There is one corner more than that. */
  readonly wide: number
  readonly deep: number
  /** The height of a corner. Nothing for a hole, and beside the land. */
  readonly height: (i: number, j: number) => number | undefined
  /**
   * What stands for the heights of 32 by 32 corners, from the corner `32 * a, 32 * b` on. As long as this is the same
   * object, so are the heights, also in another land that was made of this one. Nothing beside the land.
   */
  readonly tile: (a: number, b: number) => object | undefined
}

/**
 * Take a land apart, or that of a match, for a renderer of your own. A cell is two triangles. Both have its corners
 * `i, j` and `i + 1, j + 1`, and there is none where a corner has no height.
 */
export function cornersOf(shown: Land | Shown): LandCorners {
  // What a match shows is the land in its state, under a type that nobody can ask.
  const land = shown as Land, { grid: { cell, wide, deep }, tiles } = partsOf(land), across = tilesOf(wide), along = tilesOf(deep)
  return {
    cell, wide, deep, x: land.min.x, z: land.min.z,
    height(i, j) {
      if (i < 0 || j < 0 || i > wide || j > deep) return undefined
      const steps = tiles[(j >> 5) * across + (i >> 5)]!.heights[(j & 31) * size + (i & 31)]!
      return steps === hole ? undefined : steps / fine * cell
    },
    tile: (a, b) => a < 0 || b < 0 || a >= across || b >= along ? undefined : tiles[b * across + a]
  }
}
