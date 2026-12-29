import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as SchemaIssue from "effect/SchemaIssue"
import type { Vec2 } from "../math/Vec2.js"

export interface Graph {
  readonly size: number
  readonly locate: (point: Vec2) => number
  /** Where a unit that stands anywhere begins. `locate` when missing. */
  readonly enter?: (point: Vec2) => number
  readonly point: (id: number) => Vec2
  readonly visit: (id: number, add: (next: number, cost: number) => void) => void
  readonly estimate: (id: number, goal: number) => number
  readonly route: (ids: readonly number[], from: Vec2, to: Vec2, cost: number) => {
    readonly path: readonly [Vec2, ...Vec2[]]
    readonly cost: number
  }
  /** The same map for a unit with a radius. Missing when its author leaves room for the radius. */
  readonly fit?: (radius: number) => Graph
}

// Adjacency and lookup functions are derived from the frozen map. Only its source data is saved.
const graphs = new WeakMap<object, Graph>()

export function register<A extends object>(surface: A, graph: Graph): A {
  graphs.set(surface, graph)
  return Object.freeze(surface)
}

export function graph(surface: object, unit?: { readonly radius: number }): Graph {
  const network = graphs.get(surface)
  if (!network) throw new TypeError("Expected a navigation surface")
  if (!unit) return network
  if (!network.fit) throw new RangeError("A mesh takes no unit. Leave room for its radius in the polygons")
  if (!(unit.radius >= 0 && unit.radius < Infinity)) throw new RangeError("Expected a nonnegative unit radius")
  return network.fit(unit.radius)
}

export function decode<A, B>(build: (data: A) => B) {
  return SchemaGetter.transformEffect((data: A) => Effect.try({
    try: () => build(data),
    catch: cause => new SchemaIssue.InvalidValue({ message: String(cause) })
  }))
}

export const registered = <A extends { readonly _tag: string }>(tag: A["_tag"]) =>
  Schema.declare<A>((value): value is A => graphs.has(value as A) && (value as A)._tag === tag)
