import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as Vec2 from "../math/Vec2.js"
import { enter, fits, straighten } from "./body.js"
import { decode, graph, register, registered, type Graph } from "./surface.js"

type Rows = readonly (readonly number[])[]
export interface Grid {
  readonly _tag: "Grid"
  readonly width: number
  readonly height: number
  readonly diagonal: boolean
  readonly rows: Rows
}

function checkedCost(cost: number, size: number) {
  // Ten units per straight step, fourteen per diagonal. Even the longest simple
  // path plus its heuristic must fit in a safe integer.
  if (!Number.isSafeInteger(cost) || cost < 0 || cost > Number.MAX_SAFE_INTEGER / (28 * size)) {
    throw new RangeError("Expected a nonnegative integer terrain cost within the grid's safe range")
  }
  return cost === 0 ? 0 : cost
}

function make(rows: Rows, diagonal: boolean): Grid {
  const width = rows[0]!.length, height = rows.length
  const point = (id: number) => Vec2.make(id % width, Math.floor(id / width))
  const visitable = (x: number, y: number) => rows[y]?.[x] ?? 0
  const network = (diagonal: boolean, radius = 0): Graph => ({
    size: width * height,
    point,
    locate(at) {
      const { x, y } = at
      if (!Number.isInteger(x) || !Number.isInteger(y) || !visitable(x, y)) return -1
      return radius > 0.5 && !fits(rows, at, at, radius) ? -1 : y * width + x
    },
    estimate(id, goal) {
      const dx = Math.abs(id % width - goal % width)
      const dy = Math.abs(Math.floor(id / width) - Math.floor(goal / width))
      return 10 * (dx + dy) - (diagonal ? 6 * Math.min(dx, dy) : 0)
    },
    visit(id, add) {
      const x = id % width, y = Math.floor(id / width)
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          if (i === 0 && j === 0) continue
          const cost = visitable(x + i, y + j)
          if (!cost) continue
          if (i && j && (!diagonal || !visitable(x + i, y) || !visitable(x, y + j))) continue
          // A radius up to half a cell fits wherever a point may step.
          if (radius > 0.5 && !fits(rows, { x, y }, { x: x + i, y: y + j }, radius)) continue
          add(id + j * width + i, cost * (i && j ? 14 : 10))
        }
      }
    },
    route(ids, _, __, cost) {
      return { path: [point(ids[0]!), ...ids.slice(1).map(point)], cost: cost / 10 }
    }
  })
  return register<Grid>({ _tag: "Grid", rows, width, height, diagonal }, {
    ...network(diagonal),
    // A unit with a radius moves in any direction, so its search always takes diagonal steps.
    fit(radius) {
      return {
        ...network(true, radius),
        enter: at => enter(rows, at, radius),
        route: (ids, from) => straighten(rows, from, ids.map(point), radius)
      }
    }
  })
}

/** One cost per cell, in row-major order. Zero blocks entry and diagonal corner cutting. */
export function grid(rows: Rows, { diagonal = false }: { readonly diagonal?: boolean } = {}): Grid {
  const width = rows[0]?.length
  if (!width || typeof diagonal !== "boolean") throw new RangeError("Expected a nonempty grid and boolean diagonal flag")
  const copy = Array.from(rows, row => {
    if (row.length !== width) throw new RangeError("Expected equal grid row widths")
    return Object.freeze(Array.from(row, cost => checkedCost(cost, width * rows.length)))
  })
  return make(Object.freeze(copy), diagonal)
}

export interface Edit extends Vec2.Vec2 {
  readonly cost: number
}

/** Apply edits in order. Existing searches keep the prior grid. */
export function update(surface: Grid, edits: readonly Edit[]): Grid {
  const { size } = graph(surface)
  if (edits.length === 0) return surface
  const rows = surface.rows.slice()
  const changed = new Map<number, number[]>()
  for (const { x, y, cost } of edits) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= surface.width || y >= surface.height) {
      throw new RangeError("Grid edit outside the map")
    }
    let row = changed.get(y)
    if (!row) {
      row = rows[y]!.slice()
      changed.set(y, row)
    }
    row[x] = checkedCost(cost, size)
  }
  for (const [y, row] of changed) rows[y] = Object.freeze(row)
  return make(Object.freeze(rows), surface.diagonal)
}

const wire = Schema.Struct({
  _tag: Schema.Literal("Grid"), rows: Schema.Array(Schema.Array(Schema.Int)), diagonal: Schema.Boolean
})
export const gridSchema = wire.pipe(Schema.decodeTo(registered<Grid>("Grid"), {
  decode: decode((data: typeof wire.Type) => grid(data.rows, data)),
  encode: SchemaGetter.transform(({ _tag, rows, diagonal }: Grid) => ({ _tag, rows, diagonal }))
}))
