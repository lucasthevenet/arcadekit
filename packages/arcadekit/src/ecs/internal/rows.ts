import type * as Component from "../Component.js"
import { arrayOf, type Column, type Packed } from "../Field.js"
import type { Id } from "../Id.js"
import type * as Query from "../Query.js"
import { type Aim, define, part, type Place, pointer, seal } from "./lens.js"
import { keyOf } from "./names.js"
import { type Draft, pointed, type Range, read, type Store, type Table, table } from "./storage.js"

export function synchronous(result: unknown) {
  if (result !== undefined) throw new TypeError("A rule returns nothing, and it cannot wait. Set the fields it writes")
}

export function ranges(store: Store, query: Query.Compiled): readonly Range[] {
  const cached = store.ranges.get(query)
  if (cached) return cached
  const present = (c: Component.Any) => table(store, c).present
  const required = query.needs.map(present)
  const excluded = query.without.map(present)
  const { ids } = store.roster
  const result: Range[] = []
  let start = -1
  for (let i = 0; i < ids.length; i++) {
    const matches = ids[i] && required.every(a => a[i]) && !excluded.some(a => a[i])
    if (matches && start < 0) start = i
    if (!matches && start >= 0) {
      result.push({ start, end: i })
      start = -1
    }
  }
  if (start >= 0) result.push({ start, end: ids.length })
  store.ranges.set(query, result)
  return result
}

/** Whether a query finds one entity, without looking at the others. */
export function finds(store: Store, query: Query.Compiled, index: number) {
  const has = (component: Component.Any) => table(store, component).present[index] === 1
  return store.roster.ids[index] !== undefined && query.needs.every(has) && !query.without.some(has)
}

/** The ranges without the entities that a rule of this phase has removed. */
export function present({ store, gone }: Draft, query: Query.Compiled): readonly Range[] {
  const runs = ranges(store, query)
  if (gone.size === 0) return runs
  const out = [...gone].sort((a, b) => a - b)
  return runs.flatMap(({ start, end }) => {
    const left: Range[] = []
    for (const index of out) {
      if (index < start || index >= end) continue
      if (index > start) left.push({ start, end: index })
      start = index + 1
    }
    if (start < end) left.push({ start, end })
    return left
  })
}

export const count = (runs: readonly Range[]) => runs.reduce((n, run) => n + run.end - run.start, 0)

/** Public reads return frozen values rather than a cursor into the table. */
export function snapshots(store: Store, query: Query.Compiled, runs = ranges(store, query)): readonly object[] {
  const parts = [...query.read, ...query.write, ...query.change, ...query.may]
    .map(component => [keyOf(component.name), component, table(store, component)] as const)
  const result: object[] = []
  for (const { start, end } of runs) {
    for (let i = start; i < end; i++) {
      const entity = store.roster.ids[i]!
      const row: Record<string, unknown> = { entity }
      for (const [key, component, data] of parts) row[key] = data.present[i] ? read(data, component, i) : undefined
      for (const relation of query.links) row[keyOf(relation.name)] = pointed(store, entity, relation)
      result.push(Object.freeze(row))
    }
  }
  return Object.freeze(result)
}

const set = (query: Query.Compiled) => [...query.write, ...query.change]
const used = (query: Query.Compiled) => [...query.read, ...set(query)]

/** A component that one query sets and the other uses, on an entity that both can match. */
function contested(a: Query.Compiled, b: Query.Compiled): Component.Any | undefined {
  const excludes = (one: Query.Compiled, other: Query.Compiled) => one.without.some(component => other.needs.includes(component))
  if (excludes(a, b) || excludes(b, a)) return undefined
  return set(a).find(component => used(b).includes(component)) ?? set(b).find(component => used(a).includes(component))
}

/**
 * What the queries of one rule share while it runs.
 *
 * The first write of a tick moves a component to a table of the draft's own, and a lens keeps the columns it was aimed
 * at. So everything the rule can write moves before any lens is aimed, also where another query only reads it.
 */
export interface Lease {
  readonly draft: Draft
  /** The open passes, outermost first. A pass over chunks works on copies. */
  readonly passes: { readonly query: Query.Compiled; readonly chunks: boolean }[]
}

export function lease(draft: Draft, writes: Iterable<Component.Any>, queries: readonly Query.Compiled[]): Lease {
  for (const component of writes) draft.write(component)
  for (const query of queries) {
    if (ranges(draft.store, query).length > 0) for (const component of set(query)) draft.write(component)
  }
  return { draft, passes: [] }
}

const block = 4096

/** A component in a chunk, under its name there. */
export interface Strip {
  readonly as: string
  readonly component: Component.Any
  readonly write: boolean
}
export const strips = (query: Pick<Query.Compiled, "read" | "write" | "change">): readonly Strip[] => [
  ...query.read.map(component => ({ as: keyOf(component.name), component, write: false })),
  ...[...query.write, ...query.change].map(component => ({ as: keyOf(component.name), component, write: true }))
]

/** Visit packed copies of the columns, and write back the ones the rule may write. */
export function chunks(
  draft: Draft, parts: readonly Strip[], runs: readonly Range[], extra: object, callback: (chunk: never) => unknown
) {
  const { store } = draft
  const columns: { as: string; name: string; kind: Packed; column: Column; write: boolean }[] = []
  for (const { as, component, write } of parts) {
    if (component.kind !== "Struct") continue
    const { columns: cells } = table(store, component)
    for (const [name, { kind }] of Object.entries(component.fields)) {
      if (kind !== "value") columns.push({ as, name, kind, column: cells[name] as Column, write })
    }
  }
  // Reuse scratch columns across equal ranges in this one pass. The callback never receives a buffer of a table.
  function scratch(length: number) {
    const values: Record<string, Record<string, Column>> = Object.create(null)
    const copies = columns.map(({ as, name, kind, column, write }) => {
      // Keep hot field lookups on ordinary objects. Define own properties even for "__proto__".
      const component = values[as] ??= {}
      const slice = new (arrayOf(kind))(length)
      Object.defineProperty(component, name, { value: slice, enumerable: true })
      return { column, slice, write, flag: kind === "bool" }
    })
    for (const component of Object.values(values)) Object.freeze(component)
    let base = -1
    const entity = (offset: number): Id => {
      if (base < 0) throw new Error("This chunk was only valid inside the callback")
      if (!Number.isInteger(offset) || offset < 0 || offset >= length) throw new RangeError("Invalid chunk offset")
      return store.roster.ids[base + offset]!
    }
    const chunk = Object.freeze({ ...extra, ...values, length, entity })
    return (start: number) => {
      for (const { column, slice } of copies) slice.set(column.subarray(start, start + length))
      base = start
      try {
        synchronous(callback(chunk as never))
      } finally {
        base = -1
      }
      for (const { column, slice, write, flag } of copies) {
        if (!write) continue
        if (flag && slice.some(value => value > 1)) throw new TypeError("A chunk holds a flag that is not 0 or 1")
        if (slice.length !== length) throw new TypeError("Detached chunk")
        if (slice instanceof Float32Array || slice instanceof Float64Array) {
          for (let i = 0; i < length; i++) if (!Number.isFinite(slice[i])) throw new TypeError("A chunk holds a number that is not finite")
        }
        column.set(slice, start)
      }
    }
  }
  let full: ReturnType<typeof scratch> | undefined
  let tail: ReturnType<typeof scratch> | undefined
  let last = 0
  for (const { start, end } of runs) {
    for (let base = start; base < end; base += block) {
      const length = Math.min(end - base, block)
      if (length === block) {
        full ??= scratch(block)
        full(base)
      } else {
        if (!tail || last !== length) tail = scratch(length)
        last = length
        tail(base)
      }
    }
  }
}

/** The rows of one query of a rule, made once and leased again on every tick. */
export function rows(query: Query.Compiled) {
  const place: Place = { index: -1 }
  const prototype = {}
  let current: Lease | undefined
  let iterating = false
  const aims = [
    ...query.read.map(component => [component, part(prototype, component, place, false)] as const),
    ...set(query).map(component => [component, part(prototype, component, place, true)] as const),
    ...query.may.map(component => [component, part(prototype, component, place, false, { optional: true })] as const)
  ] satisfies readonly (readonly [Component.Any, Aim])[]
  define(prototype, "entity", { get: () => current?.draft.store.roster.ids[place.index] })
  for (const relation of query.links) pointer(prototype, relation, place, () => open().draft.store)
  const row = seal(prototype)
  const columns = strips(query)
  const open = () => {
    if (!current) throw new Error("The rows of a rule are only valid while it runs")
    return current
  }

  function visit(byChunk: boolean, f: (lease: Lease) => void) {
    const lease = open()
    if (iterating) throw new Error("Cannot nest a pass over the same rows. Name the query twice to visit pairs")
    for (const pass of lease.passes) {
      const component = (byChunk || pass.chunks) && contested(query, pass.query)
      if (component) throw new Error(`Cannot nest chunks with another pass over ${component.name}, which one of them sets`)
    }
    iterating = true
    lease.passes.push({ query, chunks: byChunk })
    try { f(lease) } finally {
      lease.passes.pop()
      iterating = false
    }
  }

  const view = Object.freeze({
    get count() { return count(present(open().draft, query)) },
    all: () => snapshots(open().draft.store, query, present(open().draft, query)),
    forEach(callback: (row: never) => unknown): undefined {
      visit(false, ({ draft: { store, gone } }) => {
        try {
          for (const { start, end } of ranges(store, query)) {
            for (let index = start; index < end; index++) {
              if (gone.size !== 0 && gone.has(index)) continue
              place.index = index
              synchronous(callback(row as never))
            }
          }
        } finally {
          place.index = -1
        }
      })
    },
    chunks(callback: (chunk: never) => unknown): undefined {
      visit(true, ({ draft }) => chunks(draft, columns, present(draft, query), {}, callback))
    }
  })

  return {
    view,
    /** Point the rows at the tables of a tick, or at none once the rule is through. */
    use(lease: Lease | undefined) {
      current = lease
      if (lease) for (const [component, aim] of aims) aim(table(lease.draft.store, component) satisfies Table)
    }
  }
}
export type Rows = ReturnType<typeof rows>
