import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import type { Commands } from "../Commands.js"
import type * as Component from "../Component.js"
import type { Entity } from "../Entity.js"
import type { Column, Field } from "../Field.js"
import type * as Prefab from "../Prefab.js"
import type * as Query from "../Query.js"
import type * as Relation from "../Relation.js"
import { emptyGraph, graph, link, Links, neighbors, unlink, type Graphs } from "./links.js"
import type * as Resource from "../Resource.js"

export interface Table {
  readonly present: Uint8Array
  readonly columns: Record<string, Column>
  readonly values: Map<number, unknown>
}

export interface Roster {
  size: number
  readonly ids: (Entity | undefined)[]
  readonly generations: number[]
  readonly free: number[]
}

export interface Range {
  readonly start: number
  readonly end: number
}

export interface Store {
  roster: Roster
  readonly graphs: Graphs
  readonly tables: Map<Component.Any, Table>
  readonly resources: Map<Resource.Any, unknown>
  ranges: WeakMap<Query.Query, readonly Range[]>
}

type Datum = Component.Value | Resource.Any
const strict = { onExcessProperty: "error" } as const
const codecFor = (data: Datum) => ({
  check: Schema.decodeUnknownSync(Schema.toType(data.schema), strict),
  encode: Schema.encodeUnknownSync(data.schema, strict),
  decode: Schema.decodeUnknownSync(data.schema, strict)
})
const codecs = new WeakMap<Datum, ReturnType<typeof codecFor>>()
export function codec(data: Datum) {
  let entry = codecs.get(data)
  if (!entry) {
    entry = codecFor(data)
    codecs.set(data, entry)
  }
  return entry
}

export function checkKeys(value: unknown, names: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name))) {
    throw new TypeError(`Expected fields [${names.join(", ")}]`)
  }
}

export function numeric(field: Field, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`Expected a finite ${field.kind}`)
  if (field.kind === "i32" && (value | 0) === value) return value
  if (field.kind === "f64") return value
  if (field.kind === "f32") {
    const rounded = Math.fround(value)
    if (!Number.isFinite(rounded)) throw new RangeError("Value exceeds f32")
    return rounded
  }
  const bits = field.array.BYTES_PER_ELEMENT * 8
  const signed = field.kind[0] === "i"
  const upper = 2 ** (bits - Number(signed))
  if (!Number.isInteger(value) || value < (signed ? -upper : 0) || value >= upper) {
    throw new RangeError(`Value exceeds ${field.kind}`)
  }
  return value
}

export function validate(component: Component.Any, value: unknown): unknown {
  switch (component.kind) {
    case "Struct": {
      const fields = Object.keys(component.fields)
      checkKeys(value, fields)
      const row: Record<string, number> = Object.create(null)
      for (const key of fields) row[key] = numeric(component.fields[key]!, value[key])
      return row
    }
    case "Value": return freeze(codec(component).check(value))
    case "Tag":
      if (value !== true) throw new TypeError("Tags represent presence")
      return true
  }
}

export function table(store: Store, component: Component.Any): Table {
  const result = store.tables.get(component)
  if (!result) throw new TypeError(`Unregistered component ${component.name}`)
  return result
}

export function allocate(component: Component.Any, length: number): Table {
  const columns: Record<string, Column> = Object.create(null)
  if (component.kind === "Struct") {
    for (const [key, field] of Object.entries(component.fields)) columns[key] = new field.array(length)
  }
  return { present: new Uint8Array(length), columns, values: new Map() }
}

export function empty(components: readonly Component.Any[], relations: readonly Relation.Any[]): Store {
  return {
    roster: { size: 0, ids: [], free: [], generations: [] },
    graphs: new Map(relations.map(r => [r, emptyGraph()])),
    tables: new Map(components.map(c => [c, allocate(c, 0)])),
    resources: new Map(),
    ranges: new WeakMap()
  }
}

export function read(data: Table, component: Component.Any, index: number): unknown {
  switch (component.kind) {
    case "Tag": return true
    case "Value": return data.values.get(index)
    case "Struct": return Object.freeze(Object.fromEntries(
      Object.entries(data.columns).map(([key, column]) => [key, column[index]])
    ))
  }
}

export function put(data: Table, component: Component.Any, index: number, value: unknown) {
  data.present[index] = 1
  if (component.kind === "Value") data.values.set(index, value)
  if (component.kind === "Struct") {
    for (const field of Object.keys(data.columns)) data.columns[field]![index] = (value as Record<string, number>)[field]!
  }
}

export function handle(index: number, generation: number): Entity {
  return Object.freeze({ index, generation }) as Entity
}

export function alive(store: Store, id: Entity): boolean {
  return !!id && store.roster.ids[id.index] === id && store.roster.generations[id.index] === id.generation
}

export function related(store: Store, id: Entity, relation: Relation.Any, direction: "forward" | "reverse") {
  const index = graph(store.graphs, relation)[direction]
  if (!alive(store, id)) return []
  return Object.freeze(neighbors(index, id.index).map(i => store.roster.ids[i]!))
}

type Change =
  | { kind: "Relate" | "Unrelate"; id: Entity; relation: Relation.Any; target: Entity }
  | { kind: "Spawn"; id: Entity; entries: readonly [Component.Any, unknown][] }
  | { kind: "Attach"; id: Entity; component: Component.Any; value: unknown }
  | { kind: "Set"; id: Entity; component: Component.Any; value: unknown }
  | { kind: "Detach"; id: Entity; component: Component.Any }
  | { kind: "Despawn"; id: Entity }

/** A draft owns only the tables it writes. Untouched columns and the roster stay shared. */
export class Draft {
  readonly store: Store
  private readonly links: Links
  private readonly owned = new Set<Component.Any>()
  private readonly changes: Change[] = []
  private copiedRoster = false
  private open = true

  constructor(base: Store) {
    this.links = new Links(base.graphs)
    this.store = { ...base, graphs: this.links.graphs, tables: new Map(base.tables), resources: new Map(base.resources) }
  }

  check() {
    if (!this.open) throw new Error("World writer has expired")
  }

  revoke() { this.open = false }

  private roster() {
    if (!this.copiedRoster) {
      const { ids, generations, free, size } = this.store.roster
      this.store.roster = { size, ids: ids.slice(), generations: generations.slice(), free: free.slice() }
      this.copiedRoster = true
    }
    return this.store.roster
  }

  write(component: Component.Any, length = 0): Table {
    this.check()
    const prior = table(this.store, component)
    const capacity = prior.present.length
    if (this.owned.has(component) && capacity >= length) return prior
    const size = length <= capacity ? capacity : Math.max(16, capacity * 2, length)
    const next = allocate(component, size)
    next.present.set(prior.present)
    for (const [key, column] of Object.entries(prior.columns)) next.columns[key]!.set(column)
    for (const [index, value] of prior.values) next.values.set(index, value)
    this.store.tables.set(component, next)
    this.owned.add(component)
    return next
  }

  setResource(resource: Resource.Any, value: unknown) {
    this.check()
    if (!this.store.resources.has(resource)) throw new TypeError(`Unregistered resource ${resource.name}`)
    this.store.resources.set(resource, freeze(codec(resource).check(value)))
  }

  set(id: Entity, component: Component.Any, value: unknown, defer = false) {
    this.check()
    if (!alive(this.store, id) || !table(this.store, component).present[id.index]) {
      throw new Error(`Entity lacks ${component.name}`)
    }
    const checked = validate(component, value)
    if (defer) this.changes.push({ kind: "Set", id, component, value: checked })
    else put(this.write(component), component, id.index, checked)
  }

  private spawn(prefab: Prefab.Prefab, props: unknown) {
    this.check()
    const layout = Object.entries(prefab.components)
    checkKeys(props, layout.filter(([, c]) => c.kind !== "Tag").map(([key]) => key))
    const entries: [Component.Any, unknown][] = layout.map(([key, component]) => {
      table(this.store, component)
      return [component, validate(component, component.kind === "Tag" ? true : props[key])]
    })
    const roster = this.roster()
    const index = roster.free.pop() ?? roster.generations.length
    const generation = roster.generations[index] ?? 1
    roster.generations[index] = generation
    const id = handle(index, generation)
    this.changes.push({ kind: "Spawn", id, entries })
    return id
  }

  /** System command handles have a shorter lifetime than the enclosing tick. */
  commands(guard: () => void, relations?: readonly Relation.Any[]): Commands {
    const edge = (kind: "Relate" | "Unrelate") => (id: Entity, relation: Relation.Any, target: Entity): undefined => {
      guard()
      if (relations && !relations.includes(relation)) throw new Error("Undeclared system relation")
      this.changes.push({ kind, id, relation, target })
    }
    return {
      relate: edge("Relate"),
      unrelate: edge("Unrelate"),
      spawn: (prefab, props) => { guard(); return this.spawn(prefab, props) },
      attach: (id, component, ...args) => {
        guard()
        table(this.store, component)
        const value = validate(component, component.kind === "Tag" ? true : args[0])
        this.changes.push({ kind: "Attach", id, component, value })
      },
      detach: (id, component) => {
        guard()
        table(this.store, component)
        this.changes.push({ kind: "Detach", id, component })
      },
      despawn: id => { guard(); this.changes.push({ kind: "Despawn", id }) }
    }
  }

  flush() {
    if (!this.changes.length) return
    const { store } = this
    const roster = this.roster()
    const touched = new Map<Entity, Set<Component.Any>>()
    for (const change of this.changes) {
      const { id } = change
      if (change.kind === "Spawn") {
        roster.size++
        roster.ids[id.index] = id
        for (const [component, value] of change.entries) {
          put(this.write(component, roster.generations.length), component, id.index, value)
        }
        continue
      }
      if (!alive(store, id)) throw new Error("Stale or foreign entity")
      if ("relation" in change) {
        const { target, relation } = change
        if (!alive(store, target)) throw new Error("Stale or foreign relation target")
        const edges = this.links.write(relation)
        if (change.kind === "Relate") link(edges, relation, id.index, target.index)
        else unlink(edges, id.index, target.index)
        continue
      }
      if (change.kind === "Set") {
        if (!table(store, change.component).present[id.index]) throw new Error(`Entity lacks ${change.component.name}`)
        put(this.write(change.component), change.component, id.index, change.value)
        continue
      }
      if (change.kind === "Despawn") {
        for (const i of this.links.dropping(id.index)) {
          if (touched.has(roster.ids[i]!)) throw new Error("Conflicting edits and despawn in one phase")
          for (const [component, current] of store.tables) {
            if (!current.present[i]) continue
            const data = this.write(component)
            data.present[i] = 0
            data.values.delete(i)
          }
          const generation = roster.generations[i]!
          if (generation >= Number.MAX_SAFE_INTEGER) throw new RangeError("Entity generation overflow")
          roster.size--
          roster.ids[i] = undefined
          roster.generations[i] = generation + 1
          roster.free.push(i)
        }
        continue
      }
      const seen = touched.get(id)
      const { component } = change
      if (seen?.has(component)) throw new Error(`Duplicate structural edit for ${component.name}`)
      if (seen) seen.add(component)
      else touched.set(id, new Set([component]))
      const data = this.write(component, roster.generations.length)
      if (change.kind === "Attach") {
        if (data.present[id.index]) throw new Error(`Entity already has ${component.name}`)
        put(data, component, id.index, change.value)
      } else {
        if (!data.present[id.index]) throw new Error(`Entity lacks ${component.name}`)
        data.present[id.index] = 0
        data.values.delete(id.index)
      }
    }
    store.ranges = new WeakMap()
    this.changes.length = 0
  }
}
