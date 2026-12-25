import type * as Message from "../../Message.js"
import type { Group } from "../../input/actions.js"
import type * as Component from "../Component.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import type { Phase } from "./facts.js"
import type { Compiled } from "../Query.js"

/** The rule of a behavior, an entity or a system, on the value that declares it. */
export const Rule = Symbol.for("arcadekit/Rule")
/** Makes the world of a scene out of its entities and systems. A scene without any never loads the engine. */
export const Build = Symbol.for("arcadekit/Build")

export type Source = Component.Any | Relation.Any | Resource.Any
export type Part = Component.Any | Relation.Any
type Run = ($: never, data?: never) => unknown

export interface Spec {
  /** A behavior and an entity's own rule run for one entity at a time. */
  readonly role: "behavior" | "own" | "system"
  readonly read: readonly Source[]
  readonly write: readonly Source[]
  readonly change: readonly Source[]
  /** The rules that sleep while an entity has this one. */
  readonly suspends: readonly Acting[]
  readonly queries: Readonly<Record<string, Compiled>>
  readonly input: Group
  readonly accepts: readonly Message.Any[]
  readonly emits: readonly Message.Any[]
  readonly sends: readonly Message.Any[]
  readonly spawns: readonly Kinded[]
  readonly phase: Phase
  readonly after: readonly Ruled[]
  readonly before: readonly Ruled[]
  readonly every: number
  readonly init?: Run
  readonly on: Readonly<Record<string, Run>>
  readonly step?: Run
  readonly chunk?: Run
}

/** Anything with a rule, as the engine sees it. */
export interface Ruled {
  readonly name: string
  readonly [Rule]: Spec
}
/** A component with a rule. */
export type Acting = Component.Any & Ruled
/** The definition of an entity, as the engine sees it. */
export type Kinded = Acting & { readonly has: Layout; readonly can: Layout }
export type Layout = readonly (Part | Component.Preset)[]

export const hasRule = <A extends object>(value: A): value is A & Ruled => Rule in value
export const isKind = (value: Ruled): value is Kinded => value[Rule].role === "own"

/** The phases of a tick, in order. */
export const phases = Object.freeze(["decide", "act", "physics", "resolve"] as const satisfies readonly Phase[])

export const isRelation = (source: Source): source is Relation.Any =>
  source.kind === "one" || source.kind === "many" || source.kind === "parent"
export const isResource = (source: Source): source is Resource.Any => source.kind === "Resource"
export const isComponent = (source: Source): source is Component.Any => !isRelation(source) && !isResource(source)
/** The part without the values it starts from. */
export const partOf = (given: Part | Component.Preset): Part => given.kind === "Preset" ? given.component : given
/** The fields that count down, in the order they were declared. */
export const timersOf = (component: Component.Any): readonly string[] => component.kind === "Struct"
  ? Object.entries(component.fields).filter(([, { kind }]) => kind === "timer").map(([name]) => name) : []
