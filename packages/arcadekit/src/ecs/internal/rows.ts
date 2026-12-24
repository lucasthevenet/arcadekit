import type * as Component from "../Component.js"
import type { Entity } from "../Entity.js"
import type { Column, Field } from "../Field.js"
import type * as Query from "../Query.js"
import { contested } from "./access.js"
import { type Draft, type Range, type Store, type Table, numeric, read, table, validate } from "./storage.js"

export function synchronous(result: unknown) {
  if (result !== undefined) throw new TypeError("ECS callbacks must be synchronous and return undefined")
}

export function ranges(store: Store, query: Query.Query): readonly Range[] {
  const cached = store.ranges.get(query)
  if (cached) return cached
  const present = (c: Component.Any) => table(store, c).present
  const required = [...Object.values(query.read), ...Object.values(query.write), ...query.with].map(present)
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

export const count = (runs: readonly Range[]) => runs.reduce((n, run) => n + run.end - run.start, 0)

/** Public reads return durable, immutable values rather than a cursor into the table. */
export function snapshots<Q extends Query.Query>(store: Store, query: Q): readonly Query.Snapshot<Q>[] {
  const entries = [...Object.entries(query.read), ...Object.entries(query.write)]
  const result: Query.Snapshot<Q>[] = []
  for (const { start, end } of ranges(store, query)) {
    for (let i = start; i < end; i++) {
      const data = Object.fromEntries(entries.map(([key, c]) => [key, read(table(store, c), c, i)]))
      result.push(Object.freeze({ ...data, entity: store.roster.ids[i]! }) as Query.Snapshot<Q>)
    }
  }
  return Object.freeze(result)
}

function readOnly(): never { throw new TypeError("Cannot write a read-only component") }

type Access = { alias: string; component: Component.Any; write: boolean }

/** What the queries of one system share while it runs. */
interface Lease {
  readonly store: Store
  readonly live: (component: Component.Any) => Table
  /** The open passes, outermost first. A pass over chunks works on copies. */
  readonly passes: { readonly query: Query.Query; readonly chunks: boolean }[]
}

/**
 * The first write of a tick moves a component to a table of the draft's own, and a cursor keeps the columns it opened
 * with. A component that any of the queries can write therefore moves before a cursor opens on it, even one that only
 * reads. Otherwise an open row would miss the write, unless an earlier system had already moved the component.
 */
export function lease(draft: Draft, queries: readonly Query.Query[]): Lease {
  const { store } = draft
  const writable = new Set(queries.flatMap(query => ranges(store, query).length ? Object.values(query.write) : []))
  return {
    store, passes: [],
    live: component => writable.has(component) ? draft.write(component) : table(store, component)
  }
}

export function rows({ store, live, passes }: Lease, query: Query.Query, guard: () => void) {
  const runs = ranges(store, query)
  const access: Access[] = [
    ...Object.entries(query.read).map(([alias, component]) => ({ alias, component, write: false })),
    ...Object.entries(query.write).map(([alias, component]) => ({ alias, component, write: true }))
  ]
  let iterating = false

  function visit(chunks: boolean, f: () => void) {
    guard()
    if (iterating) {
      throw new Error("Cannot nest iteration over the same borrowed rows. Name the query twice to visit pairs")
    }
    for (const pass of passes) {
      const component = (chunks || pass.chunks) && contested(query, pass.query)
      if (component) {
        throw new Error(`Cannot nest chunks with another pass over ${component.name}, which one of them writes`)
      }
    }
    iterating = true
    passes.push({ query, chunks })
    try { f() } finally {
      passes.pop()
      iterating = false
    }
  }

  function cursor() {
    let index = -1
    const current = () => {
      if (index < 0) throw new Error("ECS row has expired")
      return index
    }
    const row = {}
    Object.defineProperty(row, "entity", { enumerable: true, get: () => store.roster.ids[current()] })
    for (const { alias, component, write } of access) {
      const data = live(component)
      if (component.kind === "Struct") {
        const fields = {}
        for (const [name, field] of Object.entries(component.fields)) {
          const column = data.columns[name]!
          Object.defineProperty(fields, name, {
            enumerable: true,
            get: () => column[current()],
            set: write ? (value: unknown) => { column[current()] = numeric(field, value) } : readOnly
          })
        }
        Object.defineProperty(row, alias, { enumerable: true, value: Object.freeze(fields) })
      } else {
        Object.defineProperty(row, alias, {
          enumerable: true,
          get: () => read(data, component, current()),
          set: write ? (value: unknown) => { data.values.set(current(), validate(component, value)) } : readOnly
        })
      }
    }
    Object.freeze(row)
    return (callback: (row: unknown) => unknown) => {
      try {
        for (const { start, end } of runs) {
          for (index = start; index < end; index++) synchronous(callback(row))
        }
      } finally {
        index = -1
      }
    }
  }

  let nested: ReturnType<typeof cursor> | undefined
  function forEach(callback: (row: unknown) => unknown) {
    visit(false, () => {
      if (!runs.length) return
      // A pass inside another opens once per outer row, so it reuses one cursor. Any other pass gets its own, and a row
      // kept from an earlier one stays expired.
      const walk = passes.length > 1 ? nested ??= cursor() : cursor()
      walk(callback)
    })
  }

  function chunks(callback: (chunk: unknown) => unknown) {
    visit(true, () => {
      if (!runs.length) return
      const fields: { alias: string; name: string; field: Field; column: Column; write: boolean }[] = []
      for (const { alias, component, write } of access) {
        if (component.kind !== "Struct") throw new TypeError("Chunks require packed components")
        const data = live(component)
        for (const [name, field] of Object.entries(component.fields)) {
          fields.push({ alias, name, field, column: data.columns[name]!, write })
        }
      }
      // Reuse scratch columns across equal-sized ranges in this one pass. The
      // callback never receives a backing buffer of a live or published table.
      function scratch(length: number) {
        const values: Record<string, Record<string, Column>> = Object.create(null)
        const copies = fields.map(({ alias, name, field, column, write }) => {
          // Keep hot field lookups on ordinary objects. Define own properties even for "__proto__".
          const component = values[alias] ??= {}
          const slice = new field.array(length)
          Object.defineProperty(component, name, { value: slice, enumerable: true })
          return { column, slice, write }
        })
        for (const component of Object.values(values)) Object.freeze(component)
        let base = -1
        const entity = (offset: number): Entity => {
          if (base < 0) throw new Error("ECS chunk has expired")
          if (!Number.isInteger(offset) || offset < 0 || offset >= length) throw new RangeError("Invalid chunk offset")
          return store.roster.ids[base + offset]!
        }
        const chunk = Object.freeze({ ...values, length, entity })
        return (start: number) => {
          for (const { column, slice } of copies) slice.set(column.subarray(start, start + length))
          base = start
          try {
            synchronous(callback(chunk))
          } finally {
            base = -1
          }
          for (const { column, slice, write } of copies) {
            if (!write) continue
            if (slice.length !== length) throw new TypeError("Detached ECS chunk")
            if (slice instanceof Float32Array || slice instanceof Float64Array) {
              for (let i = 0; i < length; i++) if (!Number.isFinite(slice[i])) throw new TypeError("Non-finite ECS value")
            }
            column.set(slice, start)
          }
        }
      }
      const block = 4096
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
    })
  }
  return Object.freeze({ count: count(runs), forEach, chunks })
}
