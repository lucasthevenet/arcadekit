import type * as Input from "../input/actions.js"
import type * as Component from "./Component.js"
import { stored } from "./Component.js"
import type {
  Announced, Asked, Asking, Being, ComponentNames, Doing, Earlier, Facts, Finding, Free, Handling, Hearing, Holding, Known,
  Later, Messages, Moment, Nothing, PartNames, Phase, Queries, Readable, Reads, Ruled, Ruling, Spawned, State, Told, Timing, Writable,
  Writes
} from "./internal/facts.js"
import type * as Query from "./Query.js"
import { ruled } from "./internal/rule.js"

/** A component with a rule. Whatever takes a component takes a behavior, and reads its `state`. */
export type Behavior<N extends string = string, F extends Component.Fields = Component.Fields, I extends Facts = Facts> =
  & (keyof F extends never ? Component.Tag<N> : Component.Struct<N, F>)
  & Ruled<I>
export type Any = Component.Any & Ruled

/** `$` in a behavior: the entity it runs for, under the names the behavior gave its parts. */
export type Context<F, R, W, C, Q, A, E, S, I> =
  & Being & Doing<S, E> & Moment & Asking
  & Reads<R> & Writes<W> & Writes<C> & State<F> & Hearing<I> & Finding<Q> & Timing<A>

type Options =
  | "state" | "read" | "write" | "change" | "without" | "queries" | "input" | "accepts" | "emits" | "spawns" | "phase"
  | "after" | "before" | "every" | "init" | "on" | "step" | "chunk"

/** A packed run of entities. `$` has columns instead of values, and `length` says how many. */
export type Packed<F, R, W, C> =
  & Query.Chunk<{ readonly read: R; readonly write: W & C }> & Moment
  & (keyof F extends never ? unknown : {
    readonly state: Query.Columns<{ readonly state: Component.Struct<string, Extract<F, Component.Fields>> }, false>["state"]
  })

/**
 * Declare what an entity does, once for every kind of entity that does it. It is to an entity what a logic is to a scene:
 * `init` runs when it begins, `on` handles what happens, and `step` runs every tick.
 *
 * `state` is its own. `read`, `write` and `change` name the parts its entity must have, and `$` has them under those
 * names. `write` decides a value, and `change` adjusts what another rule wrote. The rule is on every entity that lists
 * the behavior in `has`, so an entity cannot have the state without the rule, and it does not compile without the parts.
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
 *   write: { heading: Heading },
 *   step: ({ state, heading, dt }) => { heading.angle += state.rate * dt }
 * })
 *
 * const Coin = Entity.make("Coin", { has: { heading: Heading, spin: Spin.with({ rate: 3 }) } })
 *
 * const Purse = Scene.simulation({ name: "Purse", entities: [Coin] })
 * export const PurseLogic = Purse.logic({ init: $ => { $.world.spawn(Coin) } })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<
  const N extends string,
  const K extends string,
  const F extends Component.Fields = {},
  const R extends Readable = {},
  const W extends Writable = {},
  const C extends Writable = {},
  const X extends readonly Component.Any[] = readonly [],
  const Q extends Queries = {},
  const I extends Input.Group = {},
  const A extends Messages = readonly [],
  const E extends Messages = readonly [],
  const S extends readonly (Component.Any & Ruled)[] = readonly [],
  const P extends Phase = "gameplay",
  const After extends readonly Ruled[] = readonly [],
  const Before extends readonly Ruled[] = readonly []
>(
  name: N,
  options:
    & { readonly [_ in K]: unknown }
    & Known<NoInfer<K>, Options>
    & Ruling<R, W, Q, E, S, P, Before, After>
    & {
      /** What only this behavior holds, for each entity on its own. */
      readonly state?: F
      /** Parts another rule writes in this phase and this one adjusts afterwards. */
      readonly change?: C & Free<C>
      /** The behavior sleeps while its entity has one of these. Its timers wait. */
      readonly without?: X
      /** What this behavior hears of the player its entity belongs to. */
      readonly input?: I
      /** What an entity, the scene or its own timers may tell it. `on` handles every one of them. */
      readonly accepts?: A
      /** Runs once, when the entity is spawned or the behavior attached. */
      readonly init?: ($: NoInfer<Omit<Context<F, R, W, C, Q, A, E, S, I>, "send" | "emit" | "input">>) => Nothing
      /** Runs once per tick, after everything in `on`. */
      readonly step?: ($: NoInfer<Context<F, R, W, C, Q, A, E, S, I>>) => Nothing
      /** In place of `step`, for thousands of entities: whole columns at a time. */
      readonly chunk?: ($: NoInfer<Packed<F, R, W, C>>) => Nothing
    }
    & Handling<NoInfer<Context<F, R, W, C, Q, A, E, S, I>>, NoInfer<A>, NoInfer<I>>
): Behavior<N, F, {
  readonly needs: PartNames<R> | PartNames<W> | PartNames<C>
  readonly phase: P
  readonly steps: Extract<K, "step" | "chunk"> extends never ? false : true
  readonly writes: ComponentNames<W>
  readonly changes: ComponentNames<C>
  readonly after: Earlier<After>
  readonly before: Later<Before>
  readonly hears: keyof I extends never ? false : true
  readonly holds:
    | Holding<R[keyof R]> | Holding<W[keyof W]> | Holding<C[keyof C]> | X[number] | Asked<Q> | Spawned<S>
    | Announced<E> | Told<A>
}> {
  const { state = {}, ...rest } = options as { readonly state?: Component.Fields }
  return Object.freeze(ruled(stored(name, state), "behavior", rest)) as never
}
