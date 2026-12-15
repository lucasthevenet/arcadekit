import { dual } from "effect/Function"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import { freeze } from "../internal/data.js"
import * as Vec2 from "../math/Vec2.js"
import { gridSchema, type Grid } from "./grid.js"
import { meshSchema, type Mesh } from "./mesh.js"
import * as Searcher from "./search.js"
import { decode, graph } from "./surface.js"

export { grid, gridSchema, update, type Edit, type Grid } from "./grid.js"
export { mesh, meshSchema, type Mesh } from "./mesh.js"
export type Surface = Grid | Mesh

const expanded = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const found = Schema.Struct({
  _tag: Schema.Literal("Found"), expanded, path: Schema.NonEmptyArray(Vec2.schema),
  cost: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
})
const unreachable = Schema.Struct({
  _tag: Schema.Literal("Unreachable"), expanded, reason: Schema.Literals(["Start", "Goal", "Disconnected"])
})
export const resultSchema = Schema.Union([found, unreachable])
export type Result = typeof resultSchema.Type

const pending = Schema.Struct({
  _tag: Schema.Literal("Searching"), expanded, from: Vec2.schema, to: Vec2.schema,
  surface: Schema.Union([gridSchema, meshSchema])
})
export type Searching = typeof pending.Type
export type Search = Searching | Result
const cursors = new WeakMap<Searching, Searcher.Cursor>()

function wrap(state: Searching, cursor: Searcher.Cursor) {
  cursors.set(state, cursor)
  return Object.freeze(state)
}

function unwrap(state: Searching) {
  const work = cursors.get(state)
  if (!work) throw new TypeError("Expected a navigation search. Restore saved searches with Nav.searchSchema")
  return work
}

/** Test a cell index or a world point on a mesh. */
export function walkable(surface: Surface, at: Vec2.Vec2) {
  return graph(surface).locate(Vec2.make(at.x, at.y)) !== -1
}

/** Snapshot the endpoints and start an A* search. No nodes are expanded yet. */
export function start(surface: Surface, from: Vec2.Vec2, to: Vec2.Vec2): Search {
  const network = graph(surface)
  from = Vec2.make(from.x, from.y)
  to = Vec2.make(to.x, to.y)
  const origin = network.locate(from), target = network.locate(to)
  if (origin < 0 || target < 0) {
    return Object.freeze({ _tag: "Unreachable", reason: origin < 0 ? "Start" : "Goal", expanded: 0 })
  }
  if (origin === target) {
    return freeze({ _tag: "Found", expanded: 0, ...network.route([origin], from, to, 0) } as const)
  }
  return wrap({ _tag: "Searching", expanded: 0, surface, from, to }, Searcher.initial(origin, target))
}

/** Expand up to budget nodes. Old searches remain valid, including across rollback. */
export const advance: {
  (search: Search, budget: number): Search
  (budget: number): (search: Search) => Search
} = dual(2, (search: Search, budget: number): Search => {
  if (!Number.isSafeInteger(budget) || budget < 0) throw new RangeError("Expected a nonnegative integer expansion budget")
  if (search._tag !== "Searching" || budget === 0) return search
  const network = graph(search.surface)
  const next = Searcher.run(network, unwrap(search), search.expanded, budget)
  switch (next._tag) {
    case "Searching": return wrap({ ...search, expanded: next.expanded }, next.cursor)
    case "Unreachable": return Object.freeze(next)
    case "Found": return freeze({
      _tag: "Found", expanded: next.expanded, ...network.route(next.ids, search.from, search.to, next.cost)
    } as const)
  }
})

/** Finish in the current tick. Prefer start/advance for searches with a work budget. */
export function findPath(surface: Surface, from: Vec2.Vec2, to: Vec2.Vec2): Result {
  const result = advance(start(surface, from, to), graph(surface).size)
  if (result._tag === "Searching") throw new Error("Search exceeded the number of nodes")
  return result
}

/** Expanded cell positions or face centres in stable map order, for debug views. */
export function explored(search: Searching): readonly Vec2.Vec2[] {
  return Searcher.explored(unwrap(search), graph(search.surface))
}

// Only restores pay to reconstruct the frontier. No engine objects, heap layout
// or transient mutation state enter a scene checkpoint.
const searching = pending.pipe(Schema.decodeTo(
  Schema.declare<Searching>((value): value is Searching => cursors.has(value as Searching)),
  {
    decode: decode(({ surface, from, to, expanded }: Searching) => {
      if (expanded >= graph(surface).size) throw new RangeError("Invalid search progress")
      const state = advance(start(surface, from, to), expanded)
      if (state._tag !== "Searching") throw new RangeError("Search already completed")
      return state
    }),
    encode: SchemaGetter.transform((state: Searching) => state)
  }
))
export const searchSchema = Schema.Union([searching, found, unreachable])
