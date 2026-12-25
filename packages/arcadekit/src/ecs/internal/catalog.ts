import * as Schema from "effect/Schema"
import * as PlayerId from "../../Player.js"
import * as Component from "../Component.js"
import type { Compiled } from "../Query.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import {
  hasRule, isComponent, isKind, isRelation, type Kinded, type Layout, type Ruled, Rule, type Source, type Spec
} from "./spec.js"

/** Who an entity belongs to. Each entity whose rules hear a player has one, and a spawn calls it `player`. */
export const Owner = Component.value("arcadekit/Player", Schema.Union([Schema.Literal("anyone"), PlayerId.Id]))

/** One part of a kind of entity, under the name the kind gave it. */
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

const entries = (layout: Layout): readonly Entry[] =>
  Object.entries(layout).map(([name, given]) => given.kind === "Preset"
    ? { name, part: given.component, preset: given.values } : { name, part: given, preset: undefined })

/** What an own rule may touch: all its entity has. A relation can only be read there. */
function own(kind: Kinded): Spec {
  const spec = kind[Rule]
  const parts = entries(kind.has)
  const pick = (test: (part: Source) => boolean) =>
    Object.fromEntries(parts.filter(({ part }) => test(part)).map(({ name, part }) => [name, part]))
  return {
    ...spec,
    read: { ...pick(part => isRelation(part)), ...spec.read },
    write: { ...pick(part => part.kind === "Struct" || part.kind === "Value"), ...spec.write }
  }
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
    const { read, write, change, without, queries, spawns } = spec
    const sources = [...Object.values(read), ...Object.values(write), ...Object.values(change)]
    const query = holder && {
      read: {}, write: {}, without,
      with: [...new Set([holder, ...sources.filter(isComponent)])]
    }
    rules.push({ name: rule.name, spec, holder, query })
    for (const source of [...sources, ...without]) visit(source)
    for (const q of Object.values(queries)) {
      for (const component of [...Object.values(q.read), ...Object.values(q.write), ...q.with, ...q.without]) visit(component)
    }
    for (const kind of spawns) visit(kind)
  }

  function enter(definition: Kinded) {
    found.components.push(definition)
    const has = entries(definition.has), can = entries(definition.can)
    const parts = [...has, ...can].map(entry => entry.part)
    for (const { name } of parts) {
      if (parts.filter(part => part.name === name).length > 1) throw new TypeError(`${definition.name} has ${name} twice`)
    }
    for (const part of parts) visit(part)
    const hears = [definition, ...parts].some(part => hasRule(part) && Object.keys(part[Rule].input).length > 0)
    if (hears) visit(Owner)
    const always = new Set<Component.Any>([
      definition, ...has.map(({ part }) => part).filter(isComponent), ...hears ? [Owner] : []
    ])
    for (const part of [...parts, definition]) {
      if (!hasRule(part)) continue
      const { read, write, change } = part[Rule]
      for (const { name, kind } of [...Object.values(read), ...Object.values(write), ...Object.values(change)]) {
        if (kind !== "Resource" && !has.some(entry => entry.part.name === name) && name !== part.name) {
          throw new TypeError(`${part.name} needs ${name}. Add it to has of ${definition.name}`)
        }
      }
    }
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
  return { kinds, rules, ...found }
}

/** The kinds of entity a query can find. */
export const findable = (kinds: readonly Kind[], { read, write, with: marks, without }: Compiled) => kinds.filter(kind =>
  [...Object.values(read), ...Object.values(write), ...marks].every(component => kind.possible.has(component)) &&
  !without.some(component => kind.always.has(component)))
