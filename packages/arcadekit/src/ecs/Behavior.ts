import type * as Input from "../input/actions.js"
import type * as Component from "./Component.js"
import type {
  Acting, Announced, Asked, Asking, Being, ComponentNames, Distinct, Doing, Earlier, Facts, Finding, Handling, Hearing, Holding, Known,
  Later, Messages, Moment, NameOf, Nothing, PartNames, Phase, Queries, Readable, Reads, Ruled, Ruling, Sent, Spawned, State, Told,
  Writable, Writes
} from "./internal/facts.js"
import { type Free, named } from "./internal/names.js"
import { stored } from "./internal/part.js"
import { ruled } from "./internal/rule.js"
import type * as Query from "./Query.js"

/** A component with a rule. Whatever takes a component takes a behavior, and reads its `state`. */
export type Behavior<N extends string, F extends Component.Fields, I extends Facts> =
  & (keyof F extends never ? Component.Tag<N> : Component.Struct<N, F> & Component.Starting<F>)
  & Ruled<I>
  & {
    /** The same behavior under another name and with a state of its own, so that an entity can have both. */
    readonly as: <const M extends string>(name: Free<M>) => Behavior<M, F, I>
  }
export type Any = Component.Any & Ruled

/** `$` in a behavior: the entity it runs for, with each part under its name. */
export type Context<
  F, R extends Readable, W extends Readable, Q, I, S extends readonly unknown[], E extends Messages, T extends Messages
> = & Being & Doing<S, E, T> & Moment & Asking & Reads<R[number]> & Writes<W[number]> & State<F> & Hearing<I, W[number]> & Finding<Q>

/** What a rule can do before anybody can hear it. */
export type Beginning<$> = Omit<$, "send" | "emit" | "input">

/** A packed run of entities. `$` has columns instead of values, and `length` says how many. */
export type Packed<F, R extends Readable, W extends Readable> =
  & Query.Chunk<{ readonly read: R; readonly write: W }> & Moment
  & (keyof F extends never ? unknown : { readonly state: Query.Packed<F, false> })

type Options =
  | "state" | "read" | "write" | "change" | "suspends" | "queries" | "input" | "accepts" | "emits" | "sends" | "spawns"
  | "phase" | "after" | "before" | "every" | "init" | "on" | "step" | "chunk"

/**
 * Declare what an entity does, once for every kind of entity that does it. It is to an entity what a logic is to a scene:
 * `init` runs when it begins, `on` handles what happens, and `step` runs every tick.
 *
 * `state` is its own. `read`, `write` and `change` list the parts its entity must have. `$` has each one by its name with
 * a small first letter. `write` decides a value, and `change` adjusts what another rule wrote. The rule is on every entity
 * that lists the behavior in `has`, so an entity cannot have the state without the rule, and it does not compile without
 * the parts.
 *
 * Whoever uses the behavior can give it other values to start from, as in `Spin({ rate: 3 })`. `Spin.as("Wobble")` is the
 * same rule once more, with a name and a state of its own.
 *
 * Handlers set fields in place and return nothing. If one throws, the tick before it stands.
 *
 * @example
 * ```ts
 * import { Behavior, Component, Entity, Field, Scene } from "arcadekit"
 *
 * const Heading = Component.make("Heading", { angle: Field.f32(0) })
 *
 * const Spin = Behavior.make("Spin", {
 *   state: { rate: Field.f32(1) },
 *   write: [Heading],
 *   step: ({ state, heading, dt }) => { heading.angle += state.rate * dt }
 * })
 *
 * const Coin = Entity.make("Coin", { has: [Heading, Spin({ rate: 3 })] })
 *
 * const Purse = Scene.simulation({ name: "Purse", entities: [Coin] })
 * export const PurseLogic = Purse.logic({
 *   init: $ => {
 *     $.world.spawn(Coin)
 *     $.world.spawn(Coin, { spin: { rate: 6 } })
 *   }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<
  const N extends string,
  const K extends string,
  const F extends Component.Fields = {},
  const R extends Readable = readonly [],
  const W extends Writable = readonly [],
  const C extends Writable = readonly [],
  const X extends readonly Acting[] = readonly [],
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
      /** What only this behavior holds, for each entity on its own. */
      readonly state?: F
      /** Parts and resources it looks at. */
      readonly read?: Distinct<R, R[number] | W[number] | C[number], W[number] | C[number]>
      /** Parts and resources whose values it decides. */
      readonly write?: Distinct<W, R[number] | W[number] | C[number], C[number]>
      /** Parts another rule writes in this phase and this one adjusts afterwards. */
      readonly change?: Distinct<C, R[number] | W[number] | C[number]>
      /** What sleeps while an entity has this behavior: its steps, its handlers and its timers. */
      readonly suspends?: X
      /** What this behavior hears of the owner of its entity. `$` has that `owner` too. */
      readonly input?: I
      /** What an entity or the scene may tell it. `on` handles every one of them. */
      readonly accepts?: A
      /** Runs once, when the entity is spawned or the behavior attached. */
      readonly init?: ($: NoInfer<Beginning<Context<F, R, readonly [...W, ...C], Q, I, S, E, T>>>) => Nothing
      /** Runs once per tick, after everything in `on`. */
      readonly step?: ($: NoInfer<Context<F, R, readonly [...W, ...C], Q, I, S, E, T>>) => Nothing
      /** In place of `step`, for thousands of entities: whole columns at a time. */
      readonly chunk?: ($: NoInfer<Packed<F, R, readonly [...W, ...C]>>) => Nothing
    }
    & Handling<NoInfer<Context<F, R, readonly [...W, ...C], Q, I, S, E, T>>, NoInfer<F>, NoInfer<A>, NoInfer<I>>
): Behavior<N, F, {
  readonly needs: PartNames<R[number] | W[number] | C[number]>
  readonly phase: P
  readonly steps: Extract<K, "step" | "chunk"> extends never ? false : true
  readonly writes: ComponentNames<W[number]>
  readonly changes: ComponentNames<C[number]>
  readonly after: Earlier<After>
  readonly before: Later<Before>
  readonly suspends: NameOf<X[number]>
  readonly hears: keyof I extends never ? false : true
  readonly holds: Holding<R[number] | W[number] | C[number]> | Asked<Q> | Spawned<S> | Announced<E> | Sent<T> | Told<A>
}> {
  const { state = {}, ...rest } = options as { readonly state?: Component.Fields }
  const made = ruled(stored(named(name, "A behavior"), state), "behavior", rest)
  return Object.freeze(Object.assign(made, { as: (other: string) => make(other as "Other", options as never) })) as never
}
