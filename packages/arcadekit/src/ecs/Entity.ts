import type * as Input from "../input/actions.js"
import type * as Component from "./Component.js"
import { stored } from "./Component.js"
import type { Context, Packed } from "./Behavior.js"
import type {
  Announced, Asked, Facts, FactsOf, Fitting, Handling, HeldBy, Holding, Known, Layout, Messages, Nothing, Phase, Queries, Ruled,
  Ruling, Spawned, Told, Unwrapped
} from "./internal/facts.js"
import type * as Relation from "./Relation.js"
import type * as Resource from "./Resource.js"
import { ruled } from "./internal/rule.js"

export { Id, same } from "./Id.js"
export type { Props } from "./internal/facts.js"

/** A kind of entity. It is a component too, which every entity of the kind has: `with: [Car]` finds the cars. */
export type Entity<
  N extends string = string, F extends Component.Fields = Component.Fields,
  L extends Layout = Layout, O extends Layout = Layout, I extends Facts = Facts
> =
  & (keyof F extends never ? Component.Tag<N> : Component.Struct<N, F>)
  & Ruled<I>
  & { readonly has: L; readonly can: O }
export type Any = Component.Any & Ruled & { readonly has: Layout; readonly can: Layout }

type Resources = Readonly<Record<string, Resource.Any>>
type Options =
  | "has" | "can" | "state" | "read" | "write" | "queries" | "input" | "accepts" | "emits" | "spawns" | "phase"
  | "after" | "before" | "every" | "init" | "on" | "step"

type Bare<L> = { readonly [K in keyof L]: Unwrapped<L[K]> }
type Linked<L> = { readonly [K in keyof L as L[K] extends Relation.Any ? K : never]: L[K] }
type Settable<L> = { readonly [K in keyof L as L[K] extends Component.Struct | Component.Value ? K : never]: L[K] }
type AnyHears<L> = true extends { [K in keyof L]: FactsOf<Unwrapped<L[K]>>["hears"] }[keyof L] ? true : false

/**
 * Declare a kind of entity: what it has, with which values, and what only it does.
 *
 * `has` lists its parts. A behavior among them brings its rule, and `Spin.with({ rate: 3 })` says how this kind differs.
 * `can` lists parts it may be given for a while, such as `Frozen`. Whoever spawns one says the rest, by the same names.
 *
 * A rule that no other kind has needs no behavior. Write `on` and `step` here, as in a scene. `$` has every part, and
 * the rule has the last word in its phase, because it runs after the behaviors.
 *
 * @example
 * ```ts
 * import { Component, Entity, Field } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.f32(), y: Field.f32() })
 *
 * export const Lift = Entity.make("Lift", {
 *   has: { at: Position },
 *   state: { top: Field.f32(8) },
 *   step: ({ at, state, dt }) => { at.y = Math.min(state.top, at.y + 2 * dt) }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<
  const N extends string,
  const K extends string,
  const L extends Layout = {},
  const O extends Layout = {},
  const F extends Component.Fields = {},
  const R extends Resources = {},
  const W extends Resources = {},
  const Q extends Queries = {},
  const I extends Input.Group = {},
  const A extends Messages = readonly [],
  const E extends Messages = readonly [],
  const S extends readonly (Component.Any & Ruled)[] = readonly [],
  const P extends Phase = "gameplay"
>(
  name: N,
  options:
    & { readonly [_ in K]: unknown }
    & Known<NoInfer<K>, Options>
    & Omit<Ruling<R, W, Q, E, S, P, never, never>, "after" | "before">
    & {
      /** The parts every entity of this kind has, under the names a spawn and `$` use. */
      readonly has?: L & Fitting<L, L, L & O>
      /** Parts it may have for a while. `$.attach` and `$.detach` add and remove them. */
      readonly can?: O & Fitting<O, L, L & O>
      /** What only the rule below holds, for each entity on its own. */
      readonly state?: F
      readonly input?: I
      readonly accepts?: A
      /** Runs once, when the entity is spawned, after the `init` of its behaviors. */
      readonly init?: ($: NoInfer<Omit<Self<L, F, R, W, Q, A, E, S, I>, "send" | "emit" | "input">>) => Nothing
      /** Runs once per tick, after its behaviors in the same phase. */
      readonly step?: ($: NoInfer<Self<L, F, R, W, Q, A, E, S, I>>) => Nothing
    }
    & Handling<NoInfer<Self<L, F, R, W, Q, A, E, S, I>>, NoInfer<A>, NoInfer<I>>
): Entity<N, F, L, O, {
  readonly needs: never
  readonly phase: P
  readonly steps: false
  readonly writes: never
  readonly changes: never
  readonly after: never
  readonly before: never
  readonly hears: keyof I extends never ? AnyHears<L & O> : true
  readonly holds:
    | HeldBy<L> | HeldBy<O> | Holding<R[keyof R]> | Holding<W[keyof W]> | Asked<Q> | Spawned<S> | Announced<E> | Told<A>
}> {
  const { state = {}, has = {}, can = {}, ...rest } = options as unknown as {
    readonly state?: Component.Fields; readonly has?: Layout; readonly can?: Layout
  }
  const made = ruled(stored(name, state), "own", rest)
  return Object.freeze(Object.assign(made, { has: Object.freeze({ ...has }), can: Object.freeze({ ...can }) })) as never
}

type Self<L, F, R, W, Q, A, E, S, I> =
  Context<F, Linked<Bare<L>> & R, Settable<Bare<L>> & W, {}, Q, A, E, S, I>
export type { Packed }
