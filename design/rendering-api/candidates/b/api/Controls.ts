import type { Effect, Layer } from "effect"
import { Context } from "effect"
import type { KeyValueStore } from "effect/persistence/KeyValueStore"
import type * as Bind from "./Bind.ts"
import type { Seat } from "./Player.ts"

export interface Trigger<out Global extends boolean = boolean> { readonly _tag: "Trigger"; readonly global: Global }
export interface Hold { readonly _tag: "Hold" }
export interface Axis { readonly _tag: "Axis" }
export interface Vector { readonly _tag: "Vector" }
export type Kind = Trigger | Hold | Axis | Vector
export type Actions = { readonly [name: string]: Kind }

/** Fires once per press, as an `on` handler. It has no readable value, so nobody re-derives edges. */
export declare const trigger: {
  (): Trigger<false>
  /** A global trigger reaches every scene that uses it. No scene can capture it. */
  (options: { readonly global: true }): Trigger<true>
}
/** True while held. */
export declare const hold: () => Hold
/** A number from -1 to 1, quantized to `steps` per direction before it is recorded. */
export declare const axis: (options?: { readonly steps?: number }) => Axis
export declare const vector: (options?: { readonly steps?: number }) => Vector

/** A typed reference to one action, for `captures`, rebinding and tests: `Helm.steer`. */
export interface Action<out Self, out K extends Kind = Kind> {
  readonly "~arcadekit/Controls/Action": { readonly Self: Self; readonly Kind: K }
  readonly controls: string
  readonly name: string
}

type Source<K> = K extends Axis ? Bind.Axis : K extends Vector ? Bind.Vector : Bind.Button
/** One seat's bindings. Every action needs one. Use null for an action this seat cannot reach. */
export type Profile<A extends Actions> = { readonly [N in keyof A]: Source<A[N]> | null }

/** What a layer supplies for a controls contract: one profile per seat. */
export interface Bound { readonly "~arcadekit/Controls/Bound": true }

type Value<K> = K extends Axis ? number : K extends Vector ? { readonly x: number; readonly y: number } : boolean
/** The continuous part of one sample. */
export type Sample<A extends Actions> = { readonly [N in keyof A as A[N] extends Trigger ? never : N]: Value<A[N]> }
export type Triggers<A extends Actions> = { readonly [N in keyof A as A[N] extends Trigger ? N : never]: A[N] }

export interface Any {
  readonly key: string
  readonly "~arcadekit/Controls": { readonly Self: unknown; readonly Actions: Actions }
}
export type Contract<Self, Name extends string, A extends Actions> =
  & Context.ServiceClass<Self, Name, Bound>
  & {
    readonly "~arcadekit/Controls": { readonly Self: Self; readonly Actions: A }
    /** Bind the actions for each seat, in seat order. */
    readonly layer: (profiles: readonly [Profile<A>, ...Profile<A>[]]) => Layer.Layer<Self>
  }
  & { readonly [N in keyof A]: Action<Self, A[N]> }

/** Declare named actions as a service. The name of a physical key never appears in a scene. */
export declare const Service: <Self>() => <const Name extends string, const A extends Actions>(
  name: Name, actions: A & { readonly [N in "key" | "layer" | "name" | "length" | "prototype"]?: never }
) => Contract<Self, Name, A>

/** The bindings in force on this machine. Overrides are saved per seat and applied on top of the layer's profile. */
export class Bindings extends Context.Service<Bindings, {
  /** Resolve with the next button this seat presses. That press reaches no scene. */
  readonly nextButton: (seat: Seat) => Effect.Effect<Bind.Button>
  readonly rebind: <K extends Kind>(seat: Seat, action: Action<unknown, K>, source: Source<NoInfer<K>>) => Effect.Effect<void>
  readonly reset: (seat: Seat) => Effect.Effect<void>
}>()("arcadekit/Controls/Bindings") {
  declare static readonly layer: Layer.Layer<Bindings, never, KeyValueStore>
}
