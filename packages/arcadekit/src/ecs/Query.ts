import type * as Component from "./Component.js"
import type * as Entity from "./Entity.js"
import type * as Field from "./Field.js"
import type { Layout } from "./Prefab.js"

export interface Query<R extends Layout = Layout, W extends Layout = Layout, C extends Component.Any = Component.Any> {
  readonly read: R
  readonly write: W
  readonly with: readonly C[]
  readonly without: readonly C[]
}

export type Any<C extends Component.Any = Component.Any> = Query<Layout<C>, Layout<C>, C>
type Values<L extends Layout> = { readonly [K in keyof L]: Component.Data<L[K]> }
type Writable<L extends Layout> = {
  readonly [K in keyof L as L[K] extends Component.Struct ? K : never]:
    { -readonly [F in keyof Component.Data<L[K]>]: number }
} & {
  -readonly [K in keyof L as L[K] extends Component.Value ? K : never]: Component.Data<L[K]>
}
export type Row<Q extends Query> = { readonly entity: Entity.Entity } & Values<Q["read"]> & Writable<Q["write"]>
export type Snapshot<Q extends Query> = { readonly entity: Entity.Entity } & Values<Q["read"]> & Values<Q["write"]>

type Columns<L extends Layout, ReadOnly extends boolean> = {
  readonly [K in keyof L]: L[K] extends Component.Struct ? {
    readonly [F in keyof L[K]["fields"]]: ReadOnly extends true ? ArrayLike<number> : Field.Column<L[K]["fields"][F]>
  } : never
}
export type Chunk<Q extends Query> = {
  readonly length: number
  readonly entity: (offset: number) => Entity.Entity
} & Columns<Q["read"], true> & Columns<Q["write"], false>

type Members<Q extends Query> = Q["read"][keyof Q["read"]] | Q["write"][keyof Q["write"]]
export interface Rows<Q extends Query> {
  readonly count: number
  /** Visit each row in entity index order. Assign to a writable field to update it. The row is valid for the current callback. */
  readonly forEach: (callback: (row: Row<Q>) => undefined) => undefined
  /** Packed components only. The numeric arrays are valid for the current callback. */
  readonly chunks: [Members<Q>] extends [Component.Struct]
    ? (callback: (chunk: Chunk<Q>) => undefined) => undefined
    : never
}

/**
 * Select matching entities and declare which columns a system may read or write. The keys in `read` and `write` become properties on each row.
 *
 * @example
 * ```ts
 * import { Component, Field, Query } from "arcadekit/ecs"
 *
 * const Speed = Component.struct("Speed", { x: Field.f32() })
 * const Stopped = Component.tag("Stopped")
 * export const Moving = Query.make({ write: { speed: Speed }, without: [Stopped] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<
  const R extends Layout = {},
  const W extends Layout<Component.Struct | Component.Value> = {},
  const C extends Component.Any = never,
  const Excluded extends Component.Any = never
>(options: {
  readonly read?: R
  readonly write?: W
  readonly with?: readonly C[]
  readonly without?: readonly Excluded[]
} = {}): Query<NoInfer<R>, NoInfer<W>, NoInfer<C | Excluded>> {
  const read = Object.freeze({ ...options.read }) as R
  const write = Object.freeze({ ...options.write }) as W
  const required = new Set<Component.Any>(options.with)
  const aliases = new Set(["entity", "length"])
  const columns = new Set<Component.Any>()
  for (const group of [read, write]) {
    for (const [key, component] of Object.entries<Component.Any>(group)) {
      if (aliases.has(key) || !key) throw new TypeError(`Invalid or duplicate query alias ${key}`)
      if (columns.has(component)) throw new TypeError(`Repeated query component ${component.name}`)
      if (group === write && component.kind === "Tag") throw new TypeError("Use attach or detach to change tags")
      aliases.add(key)
      columns.add(component)
      required.add(component)
    }
  }
  for (const excluded of options.without ?? []) {
    if (required.has(excluded)) throw new TypeError(`Contradictory query for ${excluded.name}`)
  }
  return Object.freeze({
    read, write,
    with: Object.freeze([...(options.with ?? [])]),
    without: Object.freeze([...(options.without ?? [])])
  })
}
