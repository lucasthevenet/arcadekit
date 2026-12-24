import * as Pipeable from "effect/Pipeable"
import type * as Input from "../input/actions.js"
import type * as Player from "../Player.js"
import type * as Message from "../Message.js"
import type { Random } from "../internal/world.js"
import type { Commands } from "./Commands.js"
import type * as Component from "./Component.js"
import * as Phase from "./Phase.js"
import type * as Query from "./Query.js"
import type * as Relation from "./Relation.js"
import type * as Resource from "./Resource.js"
import { writesOf } from "./internal/access.js"

export interface Time {
  readonly tick: number
  readonly dt: number
}

export interface Spec<C extends Component.Any = Component.Any, R extends Resource.Any = Resource.Any, L extends Relation.Any = Relation.Any> {
  readonly phase: Phase.Phase
  /** What this system visits as `rows`. */
  readonly query?: Query.Any<C>
  /**
   * What this system visits as `queries`, by name. They all work on the same columns, so a field written through one
   * query has its new value in the others at once. Name a query twice to visit pairs of its rows.
   */
  readonly queries?: Readonly<Record<string, Query.Any<C>>>
  readonly read?: Readonly<Record<string, R>>
  readonly write?: Readonly<Record<string, R>>
  readonly commands?: boolean
  readonly relations?: readonly L[]
  /** What this system sends its own scene, which handles it before the next system runs. The scene accepts each one. */
  readonly sends?: readonly (Message.Any & { readonly source?: never })[]
  /** What this system emits for the scenes and policies that listen to its scene. The scene emits each one. */
  readonly emits?: readonly Message.Any[]
  /** The axes and buttons this system reads, under the names it reads them by. The scene lists each one in `input`. */
  readonly actions?: Readonly<Record<string, Input.Action<string, Input.Axis | Input.Button>>>
  readonly after?: readonly string[]
  readonly before?: readonly string[]
  readonly every?: number
  readonly when?: (time: Time) => boolean
}

type Resources<S extends Spec> = {
  readonly [K in keyof S["read"]]: Resource.Data<NonNullable<S["read"]>[K]>
} & {
  -readonly [K in keyof S["write"]]: Resource.Data<NonNullable<S["write"]>[K]>
}

type Queries<S extends Spec> = {
  readonly [K in keyof S["queries"]]: Query.Rows<NonNullable<S["queries"]>[K]>
}

type Relations<S extends Spec> = S extends { relations: readonly Relation.Any[] } ? S["relations"][number] : never
type Reads<S extends Spec> = S extends { actions: Input.Group } ? Input.Values<S["actions"]> : {}

/** One member of the roster with the actions this system reads, as that member's frame left them after routing. */
export interface Seated<A> {
  readonly slot: number
  readonly player: Player.Id
  readonly input: A
}

export type Context<S extends Spec> = Time & Relation.Reader<Relations<S>> & {
  readonly random: Random
  readonly resources: Resources<S>
  /** What this system's actions hold, whoever holds them. */
  readonly input: Reads<S>
  /** Every member of the roster in slot order, with what this system's actions held for that member. */
  readonly seats: readonly Seated<Reads<S>>[]
} & (S extends { query: Query.Query } ? { readonly rows: Query.Rows<S["query"]> } : {}) &
  (S extends { queries: object } ? { readonly queries: Queries<S> } : {}) &
  (S extends { sends: readonly Message.Any[] } ? { readonly send: (message: S["sends"][number]["Type"]) => undefined } : {}) &
  (S extends { emits: readonly Message.Any[] } ? { readonly emit: (message: S["emits"][number]["Type"]) => undefined } : {}) &
  (S extends { commands: true } ? Commands<Component.Any, Relations<S>> : {})

export interface System<S extends Spec = Spec> extends Pipeable.Pipeable {
  readonly name: string
  readonly spec: S
  readonly run: (context: never) => undefined
}

function build<S extends Spec>(name: string, spec: S, run: System<S>["run"]): System<S> {
  return Object.freeze({ ...Pipeable.Prototype, name, spec: Object.freeze(spec), run })
}

/**
 * Describe when a system runs and which data it accesses. Call `make` to provide its synchronous work. Mutate only declared writable fields during a row or chunk callback.
 *
 * A system that needs two kinds of entities at once names a query for each in `queries`.
 *
 * @example
 * ```ts
 * import { Component, Field, Phase, Query, System } from "arcadekit/ecs"
 *
 * export const Position = Component.struct("Position", { x: Field.f32() })
 * export const Drift = System.define("Drift", {
 *   phase: Phase.motion,
 *   query: Query.make({ write: { position: Position } })
 * }).make(({ rows, dt }) => {
 *   rows.forEach(({ position }) => { position.x += 60 * dt })
 * })
 * ```
 *
 * @example
 * ```ts
 * import { Component, Field, Phase, Query, System } from "arcadekit/ecs"
 *
 * const Position = Component.struct("Position", { x: Field.i32() })
 * const Health = Component.struct("Health", { points: Field.u8() })
 * const Shot = Component.tag("Shot")
 *
 * // The second shot finds the health that the first one left.
 * export const Hit = System.define("Hit", {
 *   phase: Phase.contacts,
 *   queries: {
 *     shots: Query.make({ read: { at: Position }, with: [Shot] }),
 *     targets: Query.make({
 *       read: { at: Position }, write: { health: Health }
 *     })
 *   }
 * }).make(({ queries }) => {
 *   queries.shots.forEach(shot => {
 *     queries.targets.forEach(({ at, health }) => {
 *       if (at.x === shot.at.x && health.points > 0) health.points--
 *     })
 *   })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<const S extends Spec>(name: string, spec: S) {
  if (!name.trim()) throw new TypeError("Expected a system name")
  const config = {
    ...spec,
    ...(spec.queries && { queries: Object.freeze({ ...spec.queries }) }),
    ...(spec.read && { read: Object.freeze({ ...spec.read }) }),
    ...(spec.write && { write: Object.freeze({ ...spec.write }) }),
    ...(spec.actions && { actions: Object.freeze({ ...spec.actions }) }),
    ...(spec.relations && { relations: Object.freeze([...spec.relations]) }),
    ...(spec.sends && { sends: Object.freeze([...spec.sends]) }),
    ...(spec.emits && { emits: Object.freeze([...spec.emits]) }),
    ...(spec.before && { before: Object.freeze([...spec.before]) }),
    ...(spec.after && { after: Object.freeze([...spec.after]) })
  }
  return {
    make(run: (context: Context<S>) => undefined): System<S> {
      return build(name, config, run)
    }
  }
}

const order = (key: "before" | "after", systems: readonly (string | System)[]) =>
  <S extends Spec>(self: System<S>) => build(self.name, {
    ...self.spec, [key]: Object.freeze([...(self.spec[key] ?? []), ...systems.map(s => typeof s === "string" ? s : s.name)])
  }, self.run)
export const before = (...systems: readonly (string | System)[]) => order("before", systems)
export const after = (...systems: readonly (string | System)[]) => order("after", systems)
export const every = (ticks: number) => <S extends Spec>(self: System<S>): System<S> =>
  build(self.name, { ...self.spec, every: ticks }, self.run)
export const when = (predicate: (time: Time) => boolean) => <S extends Spec>(self: System<S>): System<S> =>
  build(self.name, { ...self.spec, when: predicate }, self.run)

/** Declare a chain of dependencies. Spread the result into the world's systems list. */
export function group<const T extends readonly System[]>(...systems: T): readonly System<T[number]["spec"]>[] {
  return Object.freeze(systems.map((system, index) =>
    index === 0 ? system : after(systems[index - 1]!)(system)
  ))
}

/** Stable topological order. Same-phase writers must be explicitly ordered, even transitively. */
export function plan<T extends System>(systems: readonly T[]): readonly T[] {
  const byName = new Map(systems.map(s => [s.name, s]))
  if (systems.length !== byName.size) throw new TypeError("Duplicate system name")
  const needs = new Map(systems.map(s => [s, new Set<T>()]))
  function link(a: string, b: string) {
    const first = byName.get(a)
    const last = byName.get(b)
    if (!first || !last) throw new TypeError(`Missing system in dependency ${a} → ${b}`)
    if (Phase.order.indexOf(first.spec.phase) > Phase.order.indexOf(last.spec.phase)) {
      throw new TypeError(`Dependency reverses phase order ${a} → ${b}`)
    }
    needs.get(last)!.add(first)
  }
  for (const { name, spec } of systems) {
    if (!Phase.order.includes(spec.phase)) throw new TypeError(`Unknown phase in ${name}`)
    if (!Number.isSafeInteger(spec.every ?? 1) || (spec.every ?? 1) < 1) throw new RangeError(`Invalid interval in ${name}`)
    for (const id of spec.after ?? []) link(id, name)
    for (const id of spec.before ?? []) link(name, id)
  }

  const done = new Set<T>()
  for (const phase of Phase.order) {
    const pending = systems.filter(s => s.spec.phase === phase)
    const writers = new Map<Component.Any | Resource.Any, T>()
    while (pending.length) {
      const index = pending.findIndex(s => [...needs.get(s)!].every(dependency => done.has(dependency)))
      if (index < 0) throw new TypeError(`Dependency cycle involving ${pending.map(s => s.name).join(", ")}`)
      const system = pending.splice(index, 1)[0]!
      const predecessors = needs.get(system)!
      for (const earlier of predecessors) {
        for (const ancestor of needs.get(earlier)!) predecessors.add(ancestor)
      }
      for (const value of writesOf(system.spec)) {
        const previous = writers.get(value)
        if (previous && !predecessors.has(previous)) {
          throw new TypeError(`Unordered writes to ${value.name} by ${previous.name} and ${system.name}`)
        }
        writers.set(value, system)
      }
      done.add(system)
    }
  }
  return Object.freeze([...done])
}
