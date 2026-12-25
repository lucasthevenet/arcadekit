import type * as Message from "../../Message.js"
import type { Group } from "../../input/actions.js"
import type * as Component from "../Component.js"
import type { Compiled } from "../Query.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import type { Phase, Reserved } from "./facts.js"

/** The rule of a behavior, an entity or a system, on the value that declares it. */
export const Rule = Symbol.for("arcadekit/Rule")
/** Makes the world of a scene out of its entities and systems. A scene without any never loads the engine. */
export const Build = Symbol.for("arcadekit/Build")

export type Source = Component.Any | Relation.Any | Resource.Any
export type Sources = Readonly<Record<string, Source>>
type Run = ($: never, data?: never) => unknown

export interface Spec {
  /** A behavior and an entity's own rule run for one entity at a time. */
  readonly role: "behavior" | "own" | "system"
  readonly read: Sources
  readonly write: Sources
  readonly change: Sources
  readonly without: readonly Component.Any[]
  readonly queries: Readonly<Record<string, Compiled>>
  readonly input: Group
  readonly accepts: readonly Message.Any[]
  readonly emits: readonly Message.Any[]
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
/** A behavior or a plain component with a rule. */
export type Acting = Component.Any & Ruled
/** A kind of entity, as the engine sees it. */
export type Kinded = Acting & { readonly has: Layout; readonly can: Layout }
export type Layout = Readonly<Record<string, Component.Any | Component.Preset | Relation.Any>>

export const hasRule = <A extends object>(value: A): value is A & Ruled => Rule in value
export const isKind = (value: Ruled): value is Kinded => value[Rule].role === "own"

/** The phases of a tick, in order. */
export const phases = Object.freeze(["intent", "motion", "physics", "contacts", "gameplay", "cleanup"] as const satisfies readonly Phase[])

export const reserved: ReadonlySet<string> = new Set([
  "entity", "state", "player", "tick", "dt", "random", "input", "seats", "queries", "send", "emit", "after", "cancel",
  "spawn", "despawn", "attach", "detach", "relate", "unrelate", "has", "get", "targets", "sources", "length"
] satisfies readonly Reserved[])

export const isRelation = (source: Source | Component.Preset): source is Relation.Any =>
  source.kind === "one" || source.kind === "many" || source.kind === "parent"
export const isResource = (source: Source): source is Resource.Any => source.kind === "Resource"
export const isComponent = (source: Source): source is Component.Any => !isRelation(source) && !isResource(source)
