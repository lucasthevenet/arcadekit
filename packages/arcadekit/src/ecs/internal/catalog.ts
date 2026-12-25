import * as Schema from "effect/Schema"
import * as PlayerId from "../../Player.js"
import * as Component from "../Component.js"
import type { Compiled } from "../Query.js"
import { keyOf } from "./names.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import {
  hasRule, isComponent, isKind, isRelation, type Kinded, type Layout, partOf, type Ruled, Rule, type Source, type Spec
} from "./spec.js"

/** Whose an entity is. Each entity whose rules hear a player has one, and a spawn calls it `owner`. */
export const Owner = Component.value("arcadekit/Owner", Schema.Union([Schema.Literal("anyone"), PlayerId.Id]))

/** One part of a kind of entity, under its name in a spawn. */
export interface Entry {
  readonly name: string
  readonly part: Component.Any | Relation.Any
  /** Values the definition chose in advance. */
  readonly preset: unknown
}

/** A kind of entity with everything its definition leads to. */
export interface Kind {
  readonly name: string
  readonly definition: Kinded
  readonly has: readonly Entry[]
  readonly can: readonly Entry[]
  readonly hears: boolean
  /** Components every entity of the kind has, itself included. */
  readonly always: ReadonlySet<Component.Any>
  readonly possible: ReadonlySet<Component.Any>
}

/** One rule in a world. */
export interface Running {
  readonly name: string
  readonly spec: Spec
  /** The component an entity has when the rule is on it. A system has none. */
  readonly holder: Component.Any | undefined
  /** The entities a rule about one entity runs for. */
  readonly query: Compiled | undefined
}

export interface Catalog {
  readonly kinds: readonly Kind[]
  readonly components: readonly Component.Any[]
  readonly resources: readonly Resource.Any[]
  readonly relations: readonly Relation.Any[]
  readonly rules: readonly Running[]
}

const entries = (layout: Layout): readonly Entry[] => layout.map(given => {
  const part = partOf(given)
  return { name: keyOf(part.name), part, preset: given.kind === "Preset" ? given.values : undefined }
})

/** What an own rule may touch: all its entity has. A relation can only be read there. */
function own(kind: Kinded): Spec {
  const spec = kind[Rule], parts = kind.has.map(partOf)
  return {
    ...spec,
    read: [...parts.filter(isRelation), ...spec.read],
    write: [...parts.filter(part => part.kind === "Struct" || part.kind === "Value"), ...spec.write]
  }
}

/** The entities that have all of these parts. */
const onto = (parts: readonly Component.Any[]): Compiled => {
  const needs = [...new Set(parts)]
  return { read: [], write: [], change: [], with: needs, without: [], may: [], links: [], needs }
}

/** Walk from the entities and systems of a scene to everything they use. Nothing has to be registered by hand. */
export function catalog(entities: readonly Kinded[], systems: readonly Ruled[]): Catalog {
  const kinds: Kind[] = []
  const rules: Running[] = []
  const named = new Map<string, object>()
  const found = { components: [] as Component.Any[], resources: [] as Resource.Any[], relations: [] as Relation.Any[] }

  /** Whether this is the first time. Two things of one name would share a column of a checkpoint. */
  function fresh(name: string, value: object) {
    const known = named.get(name)
    if (known !== undefined && known !== value) throw new TypeError(`Two different parts of this world are called ${name}`)
    named.set(name, value)
    return known === undefined
  }

  function visit(source: Source) {
    if (!fresh(source.name, source)) return
    if (isRelation(source)) return void found.relations.push(source)
    if (!isComponent(source)) return void found.resources.push(source)
    if (hasRule(source)) {
      if (isKind(source)) return enter(source)
      found.components.push(source)
      return follow(source, source[Rule], source)
    }
    found.components.push(source)
  }

  function follow(rule: Ruled, spec: Spec, holder: Component.Any | undefined) {
    const { read, write, change, queries, spawns } = spec
    const sources = [...read, ...write, ...change]
    rules.push({ name: rule.name, spec, holder, query: holder && onto([holder, ...sources.filter(isComponent)]) })
    for (const source of sources) visit(source)
    for (const query of Object.values(queries)) {
      for (const source of [...query.needs, ...query.without, ...query.may, ...query.links]) visit(source)
    }
    for (const kind of spawns) visit(kind)
  }

  function enter(definition: Kinded) {
    found.components.push(definition)
    const has = entries(definition.has), can = entries(definition.can)
    const parts = [...has, ...can].map(entry => entry.part)
    for (const part of parts) visit(part)
    const hears = [definition, ...parts].some(part => hasRule(part) && Object.keys(part[Rule].input).length > 0)
    if (hears) visit(Owner)
    const always = new Set<Component.Any>([
      definition, ...has.map(({ part }) => part).filter(isComponent), ...hears ? [Owner] : []
    ])
    kinds.push({
      name: definition.name, definition, has, can, hears, always,
      possible: new Set([...always, ...can.map(({ part }) => part).filter(isComponent)])
    })
    follow(definition, own(definition), definition)
  }

  for (const entity of entities) visit(entity)
  for (const system of systems) {
    if (!fresh(system.name, system)) throw new TypeError(`${system.name} is listed twice`)
    follow(system, system[Rule], undefined)
  }
  return { kinds, rules: rules.map(rule => sleeping(rule, rules)), ...found }
}

/** A rule does not find an entity that has something which suspends it. What suspends it may sleep itself. */
function sleeping(rule: Running, rules: readonly Running[]): Running {
  const { query, holder } = rule
  if (!query) return rule
  const without = rules.flatMap(other => other.holder && other.spec.suspends.some(one => one === holder) ? [other.holder] : [])
  return { ...rule, query: { ...query, without } }
}

/** The kinds of entity a query can find. */
export const findable = (kinds: readonly Kind[], { needs, without }: Compiled) => kinds.filter(kind =>
  needs.every(component => kind.possible.has(component)) && !without.some(component => kind.always.has(component)))
