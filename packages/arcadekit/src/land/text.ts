/**
 * A land in the text of a save: the name of the land that `make` gives, and the names of the tiles that a match has changed
 * since. It has none of the heights, and is as short for a large land as for a small one.
 */
import * as Schema from "effect/Schema"
import { key, type Named, namingTiles, tilesIn } from "../internal/geometry.js"
import { hole, size, type Tile } from "./tile.js"
import { differing, type Grid, type Land, partsOf, tilesOf, Value, wrongWith } from "./value.js"

const names = Schema.Array(Schema.String)
const changed = Schema.Struct({ from: Schema.String, at: Schema.Array(Schema.Int), [key]: names })
const complete = Schema.Struct({
  grid: Schema.Struct({ cell: Schema.Finite, x0: Schema.Finite, z0: Schema.Finite, wide: Schema.Int, deep: Schema.Int }), [key]: names
})
/** What a land differs in from the one of `make`. Without any difference it is the name of that one. */
export type Changed = string | typeof changed.Type
/** A land that no `make` gives. */
export type Complete = typeof complete.Type
const isChanged = Schema.is(changed), isComplete = Schema.is(complete)

const damaged = (node: string) => new TypeError(`The land of ${node} is damaged`)

/** The tiles that JSON names, by their numbers in a land. */
function tilesAt({ wide, deep }: Grid, at: readonly number[], json: Named<readonly string[]>, node: string): ReadonlyMap<number, Tile> {
  const across = tilesOf(wide), count = across * tilesOf(deep)
  if (at.length !== json[key].length || at.some((i, n) => i >= count || i <= (at[n - 1] ?? -1))) throw damaged(node)
  return new Map(tilesIn(json, node).map((tile, n) => {
    const i = at[n]!, right = wide + 1 - i % across * size, low = deep + 1 - Math.floor(i / across) * size
    // A solver and a renderer take it that there is nothing beyond the border.
    if (tile.heights.some((height, spot) => height !== hole && (spot % size >= right || spot >= low * size))) throw damaged(node)
    return [i, tile]
  }))
}

export function write(land: Land, first: Land): Changed {
  const at = differing(land, first), { tiles } = partsOf(land)
  return at.length === 0 ? first.name : { from: first.name, at, ...namingTiles(at.map(i => tiles[i]!)) }
}
export function read(json: unknown, first: Land, node: string): Land {
  if (typeof json !== "string" && !isChanged(json)) throw damaged(node)
  const from = typeof json === "string" ? json : json.from
  if (from !== first.name) {
    throw new TypeError(`${node} was saved on the land ${from}, and is ${first.name} now. ` +
      "Load the same file, and calculate a land with `arcadekit/math` instead of `Math`")
  }
  if (typeof json === "string") return first
  const { grid, tiles } = partsOf(first), own = tilesAt(grid, json.at, json, node)
  return new Value(grid, tiles.map((tile, i) => own.get(i) ?? tile))
}

export function writeAll(land: Land): Complete {
  const { grid, tiles } = partsOf(land)
  return { grid, ...namingTiles(tiles) }
}
export function readAll(json: unknown, node: string): Land {
  if (!isComplete(json) || wrongWith(json.grid)) throw damaged(node)
  const { grid } = json, tiles = tilesAt(grid, json[key].map((_, i) => i), json, node)
  if (tiles.size !== tilesOf(grid.wide) * tilesOf(grid.deep)) throw damaged(node)
  return new Value(grid, [...tiles.values()])
}
