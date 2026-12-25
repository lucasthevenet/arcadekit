import type * as Component from "./Component.js"
import type * as Field from "./Field.js"
import type { Id } from "./Id.js"

export type Layout<C extends Component.Any = Component.Any> = Readonly<Record<string, C>>

/**
 * Which entities a rule wants, and which of their components it reads or writes. The keys of `read` and `write` are the
 * names a row has them under.
 */
export interface Query<C extends Component.Any = Component.Any> {
  readonly read?: Layout<C>
  /** A mark holds nothing to write. Attach or detach it instead. */
  readonly write?: Layout<Exclude<C, Component.Tag>>
  /** What an entity must have too, such as the kind of entity it is: `with: [Car]`. */
  readonly with?: readonly C[]
  readonly without?: readonly C[]
}

type ReadBy<Q> = Q extends { readonly read: infer L } ? L : {}
type WrittenBy<Q> = Q extends { readonly write: infer L } ? L : {}
/** Every component a query names. */
export type Named<Q> =
  | ReadBy<Q>[keyof ReadBy<Q>] | WrittenBy<Q>[keyof WrittenBy<Q>]
  | (Q extends { readonly with: readonly (infer C)[] } ? C : never)
/** The components an entity must have for a query to find it. */
export type Excluded<Q> = Q extends { readonly without: readonly (infer C)[] } ? C : never

export type Values<L> = { readonly [K in keyof L]: Component.Data<L[K]> }
/** Fields of a struct can be set one by one. A value is replaced as a whole. */
export type Writable<L> = {
  readonly [K in keyof L as L[K] extends Component.Struct ? K : never]:
    { -readonly [F in keyof Component.Data<L[K]>]: Component.Data<L[K]>[F] }
} & {
  -readonly [K in keyof L as L[K] extends Component.Value ? K : never]: Component.Data<L[K]>
}
export type Row<Q> = { readonly entity: Id } & Values<ReadBy<Q>> & Writable<WrittenBy<Q>>
export type Snapshot<Q> = { readonly entity: Id } & Values<ReadBy<Q>> & Values<WrittenBy<Q>>

export type Columns<L, ReadOnly extends boolean> = {
  readonly [K in keyof L as L[K] extends Component.Struct ? K : never]: L[K] extends Component.Struct ? {
    readonly [F in keyof L[K]["fields"] as L[K]["fields"][F]["kind"] extends Field.Packed ? F : never]:
      ReadOnly extends true ? ArrayLike<number> : Field.Column<Extract<L[K]["fields"][F]["kind"], Field.Packed>>
  } : never
}
export type Chunk<Q> = {
  readonly length: number
  readonly entity: (offset: number) => Id
} & Columns<ReadBy<Q>, true> & Columns<WrittenBy<Q>, false>

export interface Rows<Q> {
  readonly count: number
  /** Visit each row in entity order. Set a writable field to change it. The row is valid for the current callback. */
  readonly forEach: (callback: (row: Row<Q>) => undefined | void) => undefined
  /** The packed columns, a few thousand entities at a time. They are valid for the current callback. */
  readonly chunks: (callback: (chunk: Chunk<Q>) => undefined | void) => undefined
  /** The rows as they stand now, frozen, to sort or to keep. */
  readonly all: () => readonly Snapshot<Q>[]
}

/** A query with nothing left out, as the engine reads it. */
export interface Compiled {
  readonly read: Layout
  readonly write: Layout
  readonly with: readonly Component.Any[]
  readonly without: readonly Component.Any[]
}

const made = new WeakSet<object>()

/**
 * Select entities by what they have. A rule can write a query in place, under `queries`. Make one here to share it
 * between a rule, a view and a test.
 *
 * @example
 * ```ts
 * import { Component, Field, Query } from "arcadekit"
 *
 * const Speed = Component.make("Speed", { x: Field.f32() })
 * const Stopped = Component.make("Stopped")
 * export const Moving = Query.make({ write: { speed: Speed }, without: [Stopped] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<const Q extends Query>(query: Q): Q {
  if (made.has(query)) return query
  const read = Object.freeze({ ...query.read }), write = Object.freeze({ ...query.write })
  const required = new Set<Component.Any>(query.with)
  const names = new Set(["entity", "length"])
  const columns = new Set<Component.Any>()
  for (const group of [read, write]) {
    for (const [name, component] of Object.entries<Component.Any>(group)) {
      if (names.has(name) || !name) throw new TypeError(`Invalid or repeated name ${name} in a query`)
      if (columns.has(component)) throw new TypeError(`A query names ${component.name} twice`)
      if (group === write && component.kind === "Tag") throw new TypeError("Use attach or detach to change a mark")
      names.add(name)
      columns.add(component)
      required.add(component)
    }
  }
  for (const excluded of query.without ?? []) {
    if (required.has(excluded)) throw new TypeError(`A query asks for ${excluded.name} and refuses it`)
  }
  const compiled: Compiled = Object.freeze({
    read, write,
    with: Object.freeze([...(query.with ?? [])]),
    without: Object.freeze([...(query.without ?? [])])
  })
  made.add(compiled)
  return compiled as unknown as Q
}

/** Any query a caller wrote, normalized. What `make` returned comes back as it is. */
export const compiled = (query: Query) => make(query) as unknown as Compiled
