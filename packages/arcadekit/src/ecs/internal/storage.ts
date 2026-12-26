import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import { jsonOf } from "../../internal/json.js"
import type * as Component from "../Component.js"
import { arrayOf, type Column, type Field, type Kind as FieldKind } from "../Field.js"
import type { Id } from "../Id.js"
import type * as Query from "../Query.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import type { Entry, Kind } from "./catalog.js"
import { emptyGraph, graph, link, Links, neighbors, unlink, type Graphs } from "./links.js"
import { Owner } from "./owner.js"
import { isRelation, type Kinded } from "./spec.js"

/** A field that is not a number is kept in an ordinary array, beside the packed columns. */
export type Cells = Column | unknown[]

/**
 * What the entities have of a component that is one value. A draft shares it with the tick before until it sets one,
 * because the rule of an entity may set any of its parts and hardly ever sets all of them.
 */
export class Values {
  private held: ReadonlyMap<number, unknown>
  private own: Map<number, unknown> | undefined

  constructor(shared?: Values) {
    this.held = shared?.held ?? new Map()
  }

  get(index: number) { return this.held.get(index) }
  set(index: number, value: unknown) { this.mine().set(index, value) }
  delete(index: number) { if (this.held.has(index)) this.mine().delete(index) }

  private mine() {
    this.held = this.own ??= new Map(this.held)
    return this.own
  }
}

export interface Table {
  readonly present: Uint8Array
  readonly columns: Record<string, Cells>
  readonly values: Values
  /** The timers that ended in this tick and were not told yet, by field. Setting one again takes it out. */
  due?: ReadonlyMap<string, Set<number>> | undefined
}

export interface Roster {
  size: number
  readonly ids: (Id | undefined)[]
  readonly kinds: (Kind | undefined)[]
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
  ranges: WeakMap<Query.Compiled, readonly Range[]>
}

type Datum = { readonly schema: Schema.ConstraintCodec<unknown, unknown> }
const strict = { onExcessProperty: "error" } as const
const codecFor = ({ schema }: Datum) => ({
  check: Schema.decodeUnknownSync(Schema.toType(schema), strict),
  ...jsonOf(schema)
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

const limits = {
  i8: [-0x80, 0x7f], u8: [0, 0xff], i16: [-0x8000, 0x7fff], u16: [0, 0xffff], i32: [-0x80000000, 0x7fffffff],
  u32: [0, 0xffffffff], timer: [0, 0xffffffff]
} as const

/** A number as its column keeps it. What does not fit is an error, and not another number. */
export function numeric(kind: Exclude<FieldKind, "bool" | "value">, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`Expected a finite ${kind}, not ${String(value)}`)
  if (kind === "f64") return value
  if (kind === "f32") {
    const rounded = Math.fround(value)
    if (!Number.isFinite(rounded)) throw new RangeError("Value exceeds f32")
    return rounded
  }
  if (kind === "timer" && !Number.isInteger(value)) throw new RangeError(`A timer counts whole ticks, not ${value}`)
  const [lower, upper] = limits[kind]
  if (!Number.isInteger(value) || value < lower || value > upper) throw new RangeError(`${value} is no ${kind}`)
  return value
}

/** Any field as its cell keeps it. */
export function cell(field: Field, value: unknown): unknown {
  switch (field.kind) {
    case "bool":
      if (typeof value !== "boolean") throw new TypeError(`Expected true or false, not ${String(value)}`)
      return value ? 1 : 0
    case "value": return freeze(codec(field as Datum).check(value))
    default: return numeric(field.kind, value)
  }
}
/** What a cell holds, as a rule reads it. */
export const uncell = (field: Field, held: unknown) => field.kind === "bool" ? held === 1 : held

type Cellular = Readonly<Record<string, unknown>>

/** The fields somebody gave. What a rule sees has them on its prototype, and can be given as it is. */
function fieldsIn(given: object): Cellular {
  const found: Record<string, unknown> = Object.create(null)
  for (const name in given) found[name] = (given as Cellular)[name]
  return found
}

/** The cells of one row. Values given come first, then the preset of the definition, then the field's own. */
export function cellsOf(component: Component.Any, given: unknown, preset?: unknown): unknown {
  switch (component.kind) {
    case "Struct": {
      if (given !== undefined && given !== true && (given === null || typeof given !== "object")) {
        throw new TypeError(`${component.name} takes its fields`)
      }
      const said = fieldsIn(given === true ? {} : given ?? {}), chosen = (preset ?? {}) as Cellular
      const row: Record<string, unknown> = Object.create(null)
      for (const group of [said, chosen]) {
        for (const name of Object.keys(group)) {
          if (!Object.hasOwn(component.fields, name)) throw new TypeError(`${component.name} has no field ${name}`)
        }
      }
      for (const [name, field] of Object.entries(component.fields)) {
        const value = Object.hasOwn(said, name) ? said[name] : Object.hasOwn(chosen, name) ? chosen[name] : field.initial
        if (value === undefined) throw new TypeError(`${component.name} needs a value for ${name}`)
        row[name] = cell(field, value)
      }
      return row
    }
    case "Value": {
      const value = given ?? preset
      if (value === undefined) throw new TypeError(`${component.name} needs a value`)
      return freeze(codec(component).check(value))
    }
    case "Tag":
      if (given !== undefined && given !== true) throw new TypeError(`${component.name} is a mark and has no values`)
      return true
  }
}

export function table(store: Store, component: Component.Any): Table {
  const result = store.tables.get(component)
  if (!result) throw new TypeError(`Nothing in this world has ${component.name}`)
  return result
}

export function allocate(component: Component.Any, length: number, values = new Values()): Table {
  const columns: Record<string, Cells> = Object.create(null)
  if (component.kind === "Struct") {
    for (const [name, { kind }] of Object.entries(component.fields)) {
      columns[name] = kind === "value" ? new Array<unknown>(length).fill(undefined) : new (arrayOf(kind))(length)
    }
  }
  return { present: new Uint8Array(length), columns, values }
}

export function empty(components: readonly Component.Any[], relations: readonly Relation.Any[]): Store {
  return {
    roster: { size: 0, ids: [], kinds: [], free: [], generations: [] },
    graphs: new Map(relations.map(r => [r, emptyGraph()])),
    tables: new Map(components.map(c => [c, allocate(c, 0)])),
    resources: new Map(),
    ranges: new WeakMap()
  }
}

/** One row as a frozen value that outlives the tick. */
export function read(data: Table, component: Component.Any, index: number): unknown {
  switch (component.kind) {
    case "Tag": return true
    case "Value": return data.values.get(index)
    case "Struct": return Object.freeze(Object.fromEntries(
      Object.entries(component.fields).map(([name, field]) => [name, uncell(field, data.columns[name]![index])])
    ))
  }
}

export function put(data: Table, component: Component.Any, index: number, cells: unknown) {
  data.present[index] = 1
  if (component.kind === "Value") data.values.set(index, cells)
  if (component.kind === "Struct") {
    for (const name of Object.keys(data.columns)) data.columns[name]![index] = (cells as Record<string, never>)[name]!
  }
}

/** Forget a row, and whatever it kept alive. */
function clear(data: Table, component: Component.Any, index: number) {
  data.present[index] = 0
  data.values.delete(index)
  for (const due of data.due?.values() ?? []) due.delete(index)
  if (component.kind !== "Struct") return
  for (const column of Object.values(data.columns)) if (Array.isArray(column)) column[index] = undefined
}

export const handle = (index: number, generation: number): Id => Object.freeze({ index, generation })

export const alive = (store: Store, id: Id) => store.roster.ids[id.index]?.generation === id.generation

export const holds = (store: Store, id: Id, component: Component.Any) =>
  alive(store, id) && table(store, component).present[id.index] === 1

export function related(store: Store, id: Id, relation: Relation.Any, direction: "forward" | "reverse"): readonly Id[] {
  const index = graph(store.graphs, relation)[direction]
  if (!alive(store, id)) return []
  return Object.freeze(neighbors(index, id.index).map(i => store.roster.ids[i]!))
}

/** What an entity holds of a relation: the one it points at, or all of them. */
export function pointed(store: Store, id: Id, relation: Relation.Any): readonly Id[] | Id | undefined {
  const ids = related(store, id, relation, "forward")
  return relation.kind === "many" ? ids : ids[0]
}

type Change =
  | { readonly kind: "Relate" | "Unrelate"; readonly id: Id; readonly relation: Relation.Any; readonly target: Id }
  | { readonly kind: "Spawn"; readonly id: Id; readonly of: Kind; readonly rows: readonly (readonly [Component.Any, unknown])[] }
  | { readonly kind: "Attach"; readonly id: Id; readonly component: Component.Any; readonly cells: unknown }
  | { readonly kind: "Detach"; readonly id: Id; readonly component: Component.Any }
  | { readonly kind: "Despawn"; readonly id: Id }

/** What a rule or a handler said, in the order it said it. */
export type Mail =
  | { readonly kind: "Entity"; readonly to: Id | Component.Any; readonly message: { readonly _tag: string } }
  | { readonly kind: "Scene"; readonly message: { readonly _tag: string } }

/** A part an entity has got, whose rule begins now. */
export interface Begun {
  readonly index: number
  readonly component: Component.Any
}

/** A draft owns only the tables it writes. Untouched columns and the roster stay shared. */
export class Draft {
  readonly store: Store
  /** Slots of entities a rule has removed in this phase. They are out of every query at once. */
  readonly gone = new Set<number>()
  mail: Mail[] = []
  private readonly links: Links
  private readonly owned = new Set<Component.Any>()
  private readonly kinds: ReadonlyMap<unknown, Kind>
  private changes: Change[] = []
  private copiedRoster = false
  private open = true

  constructor(base: Store, kinds: ReadonlyMap<unknown, Kind>) {
    this.kinds = kinds
    this.links = new Links(base.graphs)
    this.store = { ...base, graphs: this.links.graphs, tables: new Map(base.tables), resources: new Map(base.resources) }
  }

  check() {
    if (!this.open) throw new Error("World writer has expired")
  }

  revoke() { this.open = false }

  private roster() {
    if (!this.copiedRoster) {
      const { ids, kinds, generations, free, size } = this.store.roster
      this.store.roster = {
        size, ids: ids.slice(), kinds: kinds.slice(), generations: generations.slice(), free: free.slice()
      }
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
    const next = allocate(component, size, new Values(prior.values))
    next.present.set(prior.present)
    for (const [name, column] of Object.entries(prior.columns)) {
      const copy = next.columns[name]!
      if (Array.isArray(column)) for (let i = 0; i < capacity; i++) copy[i] = column[i] as never
      else (copy as Column).set(column)
    }
    if (prior.due) next.due = prior.due
    this.store.tables.set(component, next)
    this.owned.add(component)
    return next
  }

  get changed() { return this.changes.length > 0 }

  /** Whether an entity enters at the end of this phase. */
  expects(id: Id) {
    return this.changes.some(change => change.kind === "Spawn" && change.id.index === id.index && change.id.generation === id.generation)
  }

  /** Whether an entity is there for the rules that still run. */
  here(id: Id) {
    return alive(this.store, id) && !this.gone.has(id.index)
  }

  setResource(resource: Resource.Any, value: unknown): undefined {
    this.check()
    if (!this.store.resources.has(resource)) throw new TypeError(`No rule of this world reads ${resource.name}`)
    this.store.resources.set(resource, freeze(codec(resource).check(value)))
  }

  /** Change fields of a component, or replace a value. It shows at once. */
  set(id: Id, component: Component.Any, value: unknown): undefined {
    this.check()
    if (!holds(this.store, id, component)) throw new Error(`Entity ${id.index} has no ${component.name}`)
    const cells = cellsOf(component, value, read(table(this.store, component), component, id.index))
    const data = this.write(component)
    put(data, component, id.index, cells)
    if (component.kind === "Struct") for (const name of Object.keys(value as object)) data.due?.get(name)?.delete(id.index)
  }

  spawn(definition: Kinded, props: unknown): Id {
    this.check()
    const kind = this.kinds.get(definition)
    if (!kind) throw new TypeError(`This scene has no ${definition.name}. Add it to entities`)
    const given = { ...props as Readonly<Record<string, unknown>> }
    const take = (name: string) => {
      const value = given[name]
      delete given[name]
      return value
    }
    const rows: [Component.Any, unknown][] = [[definition, cellsOf(definition, take("state"))]]
    const targets: [Relation.Any, readonly Id[]][] = []
    const add = ({ name, part, preset }: Entry, value: unknown) => {
      try {
        if (part === Owner && (value ?? preset) === undefined) throw new TypeError('Say whose entity it is, or "anyone"')
        if (!isRelation(part)) rows.push([part, cellsOf(part, value, preset)])
        else if (value === undefined) throw new TypeError(`Say which entity ${part.name} points at, or null`)
        else targets.push([part, value === null ? [] : Array.isArray(value) ? value : [value]])
      } catch (cause) {
        throw new TypeError(`${definition.name}.${name}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
      }
    }
    for (const entry of kind.has) add(entry, take(entry.name))
    for (const entry of kind.can) {
      const value = take(entry.name)
      if (value !== undefined) add(entry, value)
    }
    const [unknown] = Object.keys(given)
    if (unknown !== undefined) throw new TypeError(`${definition.name} has no part ${unknown}`)
    const roster = this.roster()
    const index = roster.free.pop() ?? roster.generations.length
    const generation = roster.generations[index] ?? 1
    roster.generations[index] = generation
    const id = handle(index, generation)
    this.changes.push({ kind: "Spawn", id, of: kind, rows })
    for (const [relation, ids] of targets) for (const target of ids) this.changes.push({ kind: "Relate", id, relation, target })
    return id
  }

  despawn(id: Id): undefined {
    this.check()
    this.changes.push({ kind: "Despawn", id })
    if (alive(this.store, id)) this.gone.add(id.index)
  }

  attach(id: Id, component: Component.Any, value: unknown): undefined {
    this.check()
    table(this.store, component)
    this.changes.push({ kind: "Attach", id, component, cells: cellsOf(component, value) })
  }

  detach(id: Id, component: Component.Any): undefined {
    this.check()
    table(this.store, component)
    this.changes.push({ kind: "Detach", id, component })
  }

  relate(kind: "Relate" | "Unrelate", id: Id, relation: Relation.Any, target: Id): undefined {
    this.check()
    graph(this.store.graphs, relation)
    this.changes.push({ kind, id, relation, target })
  }

  /**
   * Bring entities and parts in and out, in the order the rules asked. Rules know nothing of each other, so what one asks
   * of an entity that another has just removed is dropped. Returns the parts whose rules begin.
   */
  flush(): readonly Begun[] {
    if (this.changes.length === 0) return []
    const { store, changes } = this
    this.changes = []
    this.gone.clear()
    const roster = this.roster()
    const begun: Begun[] = []
    for (const change of changes) {
      if (change.kind === "Spawn") this.enter(change, begun)
      else if (alive(store, change.id)) this.edit(change, begun)
    }
    store.ranges = new WeakMap()
    return begun.filter(({ index, component }) => roster.ids[index] !== undefined && table(store, component).present[index] === 1)
  }

  private enter({ id, of, rows }: Extract<Change, { kind: "Spawn" }>, begun: Begun[]) {
    const roster = this.roster()
    roster.size++
    roster.ids[id.index] = id
    roster.kinds[id.index] = of
    // The own rule of an entity begins after those of its behaviors.
    for (const [component, cells] of [...rows.slice(1), rows[0]!]) {
      put(this.write(component, roster.generations.length), component, id.index, cells)
      begun.push({ index: id.index, component })
    }
  }

  private edit(change: Exclude<Change, { kind: "Spawn" }>, begun: Begun[]) {
    const { store } = this
    const { id } = change
    switch (change.kind) {
      case "Relate":
      case "Unrelate": {
        const { target, relation } = change
        const kind = store.roster.kinds[id.index]!
        if (![...kind.has, ...kind.can].some(entry => entry.part === relation)) {
          throw new TypeError(`${kind.name} cannot point at anything with ${relation.name}. Add it to has`)
        }
        if (!alive(store, target)) return
        const edges = this.links.write(relation)
        if (change.kind === "Relate") link(edges, relation, id.index, target.index)
        else unlink(edges, id.index, target.index)
        return
      }
      case "Attach":
      case "Detach": {
        const { component } = change
        const kind = store.roster.kinds[id.index]!
        if (!kind.can.some(entry => entry.part === component)) {
          throw new TypeError(`${kind.name} cannot gain or lose ${component.name}. Add it to can`)
        }
        const data = this.write(component, store.roster.generations.length)
        if (data.present[id.index]) clear(data, component, id.index)
        if (change.kind === "Detach") return
        put(data, component, id.index, change.cells)
        begun.push({ index: id.index, component })
        return
      }
      case "Despawn":
        for (const index of this.links.dropping(id.index)) this.leave(index)
        return
      default:
        change satisfies never
    }
  }

  private leave(index: number) {
    const roster = this.roster()
    for (const [component, { present }] of this.store.tables) {
      if (present[index]) clear(this.write(component), component, index)
    }
    const generation = roster.generations[index]!
    if (generation >= Number.MAX_SAFE_INTEGER) throw new RangeError("Entity generation overflow")
    roster.size--
    roster.ids[index] = undefined
    roster.kinds[index] = undefined
    roster.generations[index] = generation + 1
    roster.free.push(index)
  }
}
