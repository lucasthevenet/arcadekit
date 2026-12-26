import type * as Input from "../input/actions.js"
import type * as Component from "./Component.js"
import type { Beginning, Context } from "./Behavior.js"
import type {
  Acting, Announced, Asked, Distinct, Earlier, Facts, Fitting, Handling, HeldBy, Holding, Kind, Known, Later, Layout, Messages,
  Nothing, Owned, Phase, Queries, Resources, Ruled, Ruling, Sent, Spawned, Told, Unwrapped
} from "./internal/facts.js"
import { type Free, named } from "./internal/names.js"
import { owned } from "./internal/owner.js"
import type * as Relation from "./Relation.js"
import { distinct, ruled } from "./internal/rule.js"
import { hasRule, isResource, partOf, Rule, type Layout as Listed } from "./internal/spec.js"

export { Id, same } from "./Id.js"
export { Owner } from "./internal/owner.js"
export type { Props } from "./internal/facts.js"

/**
 * A kind of entity. It is a component too, which every entity of the kind has: `with: [Car]` finds the cars. And it is a
 * query, which finds them with everything they have.
 */
export type Entity<
  N extends string, F extends Component.Fields, L extends Layout, O extends Layout, I extends Facts
> =
  & (keyof F extends never ? Component.Tag<N> : Component.Struct<N, F>)
  & Ruled<I>
  & { readonly has: L; readonly can: O }
export type Any = Kind

type Options =
  | "has" | "can" | "state" | "read" | "write" | "queries" | "input" | "accepts" | "emits" | "sends" | "spawns" | "phase"
  | "after" | "before" | "every" | "init" | "on" | "step"

type Parts<L extends Layout> = Unwrapped<L[number]>
type Settable<L extends Layout> = Extract<Parts<L>, Component.Struct | Component.Value>
/** What an entity holds itself, when a row shows it beside its parts. */
type Own<N extends string, F extends Component.Fields> = keyof F extends never ? never : Component.Struct<N, F>

/** `$` in the rule of an entity: all that every entity of the kind has. */
type Self<
  L extends Layout, F, R extends Resources, W extends Resources, Q, I, S extends readonly unknown[], E extends Messages, T extends Messages
> = Context<F, readonly (Extract<Parts<L>, Relation.Any> | R[number])[], readonly (Settable<L> | W[number])[], Q, I, S, E, T>

/** What a caller without types gets wrong about the parts of an entity, said where it is defined. */
function fitting(name: string, state: object, has: Listed, can: Listed) {
  const always = has.map(partOf), parts = [...always, ...can.map(partOf)]
  distinct(name, [...parts, ...Object.keys(state).length > 0 ? [{ name }] : []])
  for (const part of parts) {
    if (!hasRule(part)) continue
    const { read, write, change } = part[Rule]
    const absent = [...read, ...write, ...change].find(source => !isResource(source) && source.name !== part.name &&
      !always.some(({ name }) => name === source.name))
    if (absent) throw new TypeError(`${part.name} needs ${absent.name}. Add it to has of ${name}`)
  }
}

/**
 * Declare a kind of entity: what it has, with which values, and what only it does.
 *
 * `has` lists its parts. A behavior among them brings its rule, and `Spin({ rate: 3 })` says how this kind differs.
 * `can` lists parts it may be given for a while, such as `Frozen`. Whoever spawns one says the rest, and calls each part
 * by its name with a small first letter. A list that several kinds share spreads into both.
 *
 * A kind with a rule that hears `input` has `Entity.Owner` too, so whoever spawns one says whose it is.
 *
 * A rule that no other kind has needs no behavior. Write `state`, `on` and `step` here, as in a scene. `$` has every part,
 * and the rule has the last word in its phase, because it runs after the behaviors.
 *
 * @example
 * ```ts
 * import { Component, Entity, Field } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.f32(), y: Field.f32() })
 *
 * export const Lift = Entity.make("Lift", {
 *   has: [Position],
 *   state: { top: Field.f32(8) },
 *   step: ({ position, state, dt }) => { position.y = Math.min(state.top, position.y + 2 * dt) }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<
  const N extends string,
  const K extends string,
  const L extends Layout = readonly [],
  const O extends Layout = readonly [],
  const F extends Component.Fields = {},
  const R extends Resources = readonly [],
  const W extends Resources = readonly [],
  const Q extends Queries = {},
  const I extends Input.Group = {},
  const A extends Messages = readonly [],
  const E extends Messages = readonly [],
  const T extends Messages = readonly [],
  const S extends readonly Acting[] = readonly [],
  const P extends Phase = "act",
  const After extends readonly Ruled[] = readonly [],
  const Before extends readonly Ruled[] = readonly []
>(
  name: Free<N>,
  options:
    & { readonly [_ in K]: unknown }
    & Known<NoInfer<K>, Options>
    & Ruling<Q, E, T, S, P, Before, After>
    & {
      /** The parts every entity of this kind has. */
      readonly has?: Fitting<L, Owned<L, O, I>[number], L[number] | O[number] | Own<N, F>>
      /** Parts it may have for a while. `$.attach` and `$.detach` add and remove them. */
      readonly can?: Fitting<O, Owned<L, O, I>[number], L[number] | O[number] | Own<N, F>>
      /** What only the rule below holds, for each entity on its own. */
      readonly state?: F
      /** Resources the rule looks at. It has every part of its entity without a list. */
      readonly read?: Distinct<R, R[number] | W[number] | Parts<L>, W[number]>
      /** Resources whose values the rule decides. */
      readonly write?: Distinct<W, R[number] | W[number] | Parts<L>>
      readonly input?: I
      readonly accepts?: A
      /** Runs once, when the entity is spawned, after the `init` of its behaviors. */
      readonly init?: ($: NoInfer<Beginning<Self<Owned<L, O, I>, F, R, W, Q, I, S, E, T>>>) => Nothing
      /** Runs once per tick, after its behaviors in the same phase. */
      readonly step?: ($: NoInfer<Self<Owned<L, O, I>, F, R, W, Q, I, S, E, T>>) => Nothing
    }
    & Handling<NoInfer<Self<Owned<L, O, I>, F, R, W, Q, I, S, E, T>>, NoInfer<F>, NoInfer<A>, NoInfer<I>>
): Entity<N, F, Owned<L, O, I>, O, {
  readonly needs: never
  readonly phase: P
  readonly steps: false
  readonly writes: never
  readonly changes: never
  readonly after: Earlier<After>
  readonly before: Later<Before>
  readonly suspends: never
  readonly hears: keyof I extends never ? false : true
  readonly holds: HeldBy<Owned<L, O, I>> | HeldBy<O> | Holding<R[number] | W[number]> | Asked<Q> | Spawned<S> | Announced<E> | Sent<T> | Told<A>
}> {
  const { state = {}, has: listed = [], can = [], ...rest } = options as unknown as {
    readonly state?: Component.Fields; readonly has?: Listed; readonly can?: Listed; readonly input?: Input.Group
  }
  named(name, "An entity")
  const has = owned(listed, can, rest.input)
  fitting(name, state, has, can)
  // An entity is spawned and not listed in `has`, so its definition takes no other values.
  const base = Object.keys(state).length === 0
    ? { kind: "Tag" as const, name } : { kind: "Struct" as const, name, fields: Object.freeze({ ...state }) }
  return Object.freeze(Object.assign(ruled(base, "own", rest), { has: Object.freeze([...has]), can: Object.freeze([...can]) })) as never
}
