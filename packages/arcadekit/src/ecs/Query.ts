import type * as Component from "./Component.js"
import type * as Field from "./Field.js"
import type { Id } from "./Id.js"
import type { Clear, Kind, Whole } from "./internal/facts.js"
import { keyOf, type KeyOf } from "./internal/names.js"
import { hasRule, isComponent, isKind, isRelation, type Kinded, partOf } from "./internal/spec.js"
import type * as Relation from "./Relation.js"

/**
 * Which entities a rule wants, and which of their components it reads, writes or changes. A row has each one by its name
 * with a small first letter.
 */
export interface Query<C extends Component.Any = Component.Any> {
  readonly read?: readonly C[]
  /** What the rule decides. A mark holds nothing to write. Attach or detach it instead. */
  readonly write?: readonly Exclude<C, Component.Tag>[]
  /** What the rule adjusts after another one wrote it. */
  readonly change?: readonly Exclude<C, Component.Tag>[]
  /** What an entity must have too, such as the kind of entity it is: `with: [Car]`. */
  readonly with?: readonly C[]
  readonly without?: readonly C[]
}
/** What a rule and a world can look for: a query, or the definition of an entity, which finds every one of that kind. */
export type Any = Query | Kind

type In<Q, K extends string> = Q extends { readonly [_ in K]: readonly (infer C)[] } ? C : never
/** Every component a query names. */
export type Named<Q> = Q extends Kind ? Q : In<Q, "read"> | In<Q, "write"> | In<Q, "change"> | In<Q, "with">
/** The components an entity must not have for a query to find it. */
export type Excluded<Q> = Q extends Kind ? never : In<Q, "without">

type Key<C> = C extends { readonly name: infer N extends string } ? KeyOf<N> : never
export type Values<C> = { readonly [P in C as Key<P>]: Component.Data<P> }
type Structs<C> = Extract<C, Component.Struct>
/** Fields of a struct can be set one by one. A value is replaced as a whole. */
export type Writable<C> =
  & { readonly [P in Structs<C> as Key<P>]: { -readonly [F in keyof Component.Data<P>]: Component.Data<P>[F] } }
  & { -readonly [P in Exclude<C, Component.Struct> as Key<P>]: Component.Data<P> }
type Decided<Q> = In<Q, "write"> | In<Q, "change">

/** One entity a query found. The row of a definition has everything the entity has, and nothing in it can be set. */
export type Row<Q> = Q extends Kind ? Whole<Q> : { readonly entity: Id } & Values<In<Q, "read">> & Writable<Decided<Q>>
export type Snapshot<Q> = Q extends Kind ? Whole<Q> : { readonly entity: Id } & Values<In<Q, "read"> | Decided<Q>>

export type Packed<F, ReadOnly extends boolean> = {
  readonly [K in keyof F as F[K] extends Field.Field<Field.Packed> ? K : never]:
    ReadOnly extends true ? ArrayLike<number> : F[K] extends Field.Field<infer P extends Field.Packed> ? Field.Column<P> : never
}
export type Columns<C, ReadOnly extends boolean> = {
  readonly [P in Structs<C> as Key<P>]: Packed<P["fields"], ReadOnly>
}
export type Chunk<Q> = {
  readonly length: number
  readonly entity: (offset: number) => Id
} & (Q extends { readonly has: readonly (infer P)[] } ? Columns<P | Q, true> : Columns<In<Q, "read">, true> & Columns<Decided<Q>, false>)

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
  readonly read: readonly Component.Any[]
  readonly write: readonly Component.Any[]
  readonly change: readonly Component.Any[]
  readonly with: readonly Component.Any[]
  readonly without: readonly Component.Any[]
  /** Parts a row shows when the entity has them. */
  readonly may: readonly Component.Any[]
  /** Whom the entity of a row points at. */
  readonly links: readonly Relation.Any[]
  /** What an entity must have, each once. */
  readonly needs: readonly Component.Any[]
}

const known = new WeakMap<object, Compiled>()

/** The definition of an entity as a query for all of its kind. */
function whole(kind: Kinded): Compiled {
  const has = kind.has.map(partOf), can = kind.can.map(partOf)
  return {
    read: [...has.filter(isComponent), ...kind.kind === "Struct" ? [kind] : []], write: [], change: [],
    with: [kind], without: [], may: can.filter(isComponent), links: [...has, ...can].filter(isRelation), needs: [kind]
  }
}

function plain(query: Query): Compiled {
  const copy = <A>(list: readonly A[] = []) => Object.freeze([...list])
  const read = copy(query.read), write = copy(query.write), change = copy(query.change), without = copy(query.without)
  const names = new Map<string, string>()
  for (const component of [...read, ...write, ...change]) {
    if (component === undefined) throw new TypeError("A query names a component before it is declared")
    const key = keyOf(component.name), other = names.get(key)
    if (other === component.name) throw new TypeError(`A query names ${component.name} twice`)
    if (other !== undefined) throw new TypeError(`${component.name} and ${other} are both ${key} here. Rename one of them`)
    names.set(key, component.name)
  }
  for (const { kind, name } of [...write, ...change] as readonly Component.Any[]) {
    if (kind === "Tag") throw new TypeError(`A query writes the mark ${name}. Use attach and detach`)
  }
  const needs = [...new Set([...read, ...write, ...change, ...query.with ?? []])]
  const excluded = without.find(component => needs.includes(component))
  if (excluded) throw new TypeError(`A query asks for ${excluded.name} and refuses it`)
  return { read, write, change, with: copy(query.with), without, may: [], links: [], needs }
}

/** Any query a caller wrote, checked and with nothing left out. */
export function compiled(query: Query | Kinded): Compiled {
  let result = known.get(query)
  if (!result) {
    result = Object.freeze(hasRule(query) && isKind(query) ? whole(query) : plain(query as Query))
    known.set(query, result)
  }
  return result
}

/**
 * Select entities by what they have. A rule can write a query in place, under `queries`. Make one here to share it
 * between a rule, a view and a test. The definition of an entity is a query too, for all of its kind.
 *
 * @example
 * ```ts
 * import { Component, Field, Query } from "arcadekit"
 *
 * const Speed = Component.make("Speed", { x: Field.f32() })
 * const Stopped = Component.make("Stopped")
 * export const Moving = Query.make({ write: [Speed], without: [Stopped] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<const Q extends Query>(query: Q & Clear<Q>): Q {
  compiled(query as Query)
  return Object.freeze(query)
}
