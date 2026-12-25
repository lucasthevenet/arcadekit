import type * as Input from "../input/actions.js"
import type * as Player from "../Player.js"
import type * as Component from "./Component.js"
import type { Id } from "./Id.js"
import type {
  Acting, Added, Announced, Asked, Asking, Distinct, Doing, Earlier, Facts, Finding, Holding, Known, Later, Messages, Moment, Nothing,
  Needs, Phase, Queries, Reads, Resources, Ruled, Ruling, Sent, Spawned, Writes
} from "./internal/facts.js"
import type { Named } from "./Query.js"
import { ruled } from "./internal/rule.js"

/** A rule about many entities at once. */
export interface System<N extends string = string, I extends Facts = Facts, Asks = unknown, Engine = unknown> extends Ruled<I> {
  readonly kind: "System"
  readonly name: N
  /** The components its queries need. One that no entity of the scene has makes the rule pointless. */
  readonly "~arcadekit/Asks"?: Asks
  /** The solver it runs, for physics. */
  readonly engine?: Engine
}
export type Any = Ruled & { readonly kind: "System" }

type Options =
  | "read" | "write" | "queries" | "input" | "emits" | "sends" | "spawns" | "phase" | "after" | "before" | "every" | "step"

/** One member of the roster with the actions a system reads, as that member's frame left them after routing. */
export interface Seated<A> {
  readonly slot: number
  readonly player: Player.Id
  readonly input: A
}

type Seats<I> = keyof I extends never ? unknown : {
  /** What its actions hold, whoever holds them. */
  readonly input: Input.Values<I>
  /** Every member of the roster in slot order, with what that member holds. */
  readonly seats: readonly Seated<Input.Values<I>>[]
}

export type Context<
  R extends Resources, W extends Resources, Q, I, S extends readonly unknown[], E extends Messages, T extends Messages
> =
  & Moment & Asking & Doing<S, E, T> & Reads<R[number]> & Writes<W[number]> & Finding<Q> & Seats<I>
  & {
    has(entity: Id, part?: Component.Any): boolean
    readonly despawn: (entity: Id) => undefined
    attach<C extends Component.Any>(entity: Id, part: C, ...values: Added<C>): undefined
    detach(entity: Id, part: Component.Any): undefined
  }

type Wanted<Q> = { [K in keyof Q]: Named<Q[K]> }[keyof Q]

/**
 * Declare a rule about several entities at once, such as which of two players gets a coin. It runs once per tick and
 * visits its `queries`, after every entity has moved. What concerns one entity on its own is a `Behavior`.
 *
 * @example
 * ```ts
 * import { Component, Field, System } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.i32() })
 * const Health = Component.make("Health", { points: Field.u8(3) })
 * const Shot = Component.make("Shot")
 *
 * // The second shot finds the health that the first one left.
 * export const Hit = System.make("Hit", {
 *   queries: {
 *     shots: { read: [Position], with: [Shot] },
 *     targets: { read: [Position], write: [Health] }
 *   },
 *   step: ({ queries, despawn }) => {
 *     queries.shots.forEach(shot => {
 *       queries.targets.forEach(({ position, health }) => {
 *         if (position.x !== shot.position.x || health.points === 0) return
 *         health.points--
 *         despawn(shot.entity)
 *       })
 *     })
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
  const R extends Resources = readonly [],
  const W extends Resources = readonly [],
  const Q extends Queries = {},
  const I extends Input.Group = {},
  const E extends Messages = readonly [],
  const T extends Messages = readonly [],
  const S extends readonly Acting[] = readonly [],
  const P extends Phase = "resolve",
  const After extends readonly Ruled[] = readonly [],
  const Before extends readonly Ruled[] = readonly []
>(
  name: N,
  options:
    & { readonly [_ in K]: unknown }
    & Known<NoInfer<K>, Options>
    & Ruling<Q, E, T, S, P, Before, After>
    & {
      readonly read?: Distinct<R, R[number] | W[number], W[number]>
      readonly write?: Distinct<W, R[number] | W[number]>
      /** The axes and buttons it reads. */
      readonly input?: I
      readonly step: ($: NoInfer<Context<R, W, Q, I, S, E, T>>) => Nothing
    }
): System<N, {
  readonly needs: never
  readonly phase: P
  readonly steps: true
  readonly writes: never
  readonly changes: never
  readonly after: Earlier<After>
  readonly before: Later<Before>
  readonly suspends: never
  readonly hears: false
  readonly holds: Holding<R[number] | W[number]> | Exclude<Asked<Q>, Needs> | Spawned<S> | Announced<E> | Sent<T>
}, Wanted<Q>, never> {
  if (!name.trim()) throw new TypeError("Expected a system name")
  return Object.freeze(ruled({ kind: "System", name }, "system", options)) as never
}
