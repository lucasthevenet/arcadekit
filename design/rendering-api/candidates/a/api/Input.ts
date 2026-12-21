import { type Effect, type Layer, Context, Schema } from "effect"
import type { KeyValueStore } from "effect/persistence"
import * as Message from "./Message.ts"
import * as Player from "./Player.ts"
import * as Scene from "./Scene.ts"

// Physical sources. The existing vocabulary (key, pad, stick, chord, touch, analog...) is kept; this is a subset.

export interface ButtonSource { readonly kind: "ButtonSource" }
export interface AxisSource { readonly kind: "AxisSource" }
export declare function key(code: string): ButtonSource
export declare function pad(button: string): ButtonSource
export declare function keys(negative: string, positive: string): AxisSource
export declare function padAxis(axis: string): AxisSource

// Controls: what an action measures, and the default sources that drive it.

export interface Axis { readonly _tag: "Axis" }
export interface Button { readonly _tag: "Button" }
export type Control = Axis | Button

interface Defaults<S> {
  /** Replacement defaults for a seat, for two players sharing one keyboard. Other seats use the first argument. */
  readonly seats?: Readonly<Record<number, readonly S[]>>
}
/** A continuous value in [-1, 1]. The strongest source wins. */
export declare function axis(
  sources: readonly AxisSource[], options?: Defaults<AxisSource> & { readonly steps?: number }
): Axis
/** A held button. A scene reads it as a boolean and handles its press edge in `press`. */
export declare function button(sources: readonly ButtonSource[], options?: Defaults<ButtonSource> & {
  /** A shortcut. `captures: "all"` lets it through; only naming it explicitly stops it. */
  readonly global?: boolean
  /** Extra presses while held, in ticks. */
  readonly repeat?: { readonly delay: number; readonly interval: number }
}): Button

/** A named control. Its id is the wire, recording and persistence key. */
export interface Action<out Id extends string = string, out C extends Control = Control> {
  readonly id: Id
  readonly control: C
}
export type Group = Readonly<Record<string, Action>>

/** Declare a feature's controls next to the feature. `Sail.steer` is an action, `Sail` is a group. */
export declare function actions<const N extends string, const C extends Readonly<Record<string, Control>>>(
  name: N, controls: C
): { readonly [K in keyof C & string]: Action<`${N}.${K}`, C[K]> }

export type Value<A> = A extends Action<string, infer C> ? C extends Axis ? number : boolean : never
export type Buttons<G> = { [K in keyof G]: G[K] extends Action<string, Button> ? K : never }[keyof G]

/** What a scene stops from reaching anything behind it. */
export type Captures = "all" | readonly (Action | Group)[]

// Rebinding is state, so it is a scene. The host mounts this one above the root.

type SourceOf<C> = C extends Axis ? AxisSource : ButtonSource
export interface Binding { readonly action: string }
/** Typed pairing of an action with a source of the matching kind. */
export declare function bind<C extends Control>(action: Action<string, C>, ...sources: readonly SourceOf<NoInfer<C>>[]): Binding

const BindingSchema: Schema.Codec<Binding> = Schema.Struct({ action: Schema.String })

/** The next physical source this seat activates becomes the action's binding. The seat is mute until then. */
export class Listen extends Message.make("Listen", { seat: Player.Seat, action: Schema.String }) {}
export class Rebind extends Message.make("Rebind", { seat: Player.Seat, binding: BindingSchema }) {}
export class ResetBindings extends Message.make("ResetBindings", { seat: Player.Seat }) {}

const ListeningTo = Schema.Struct({ seat: Player.Seat, action: Schema.String })

/** Built-in local scene that owns every seat's bindings. Read, message and stub it like any other scene. */
export const Bindings = Scene.local({
  name: "Bindings",
  model: Schema.Struct({ listening: Schema.NullOr(ListeningTo), sources: Schema.Array(BindingSchema) }),
  messages: [Listen, Rebind, ResetBindings],
  shares: ({ model }): {
    readonly listening: typeof ListeningTo.Type | null
    /** Every action declared with `Input.actions`, in declaration order. */
    readonly actions: readonly Action[]
    readonly label: (seat: Player.Seat, action: Action) => string
  } => ({ listening: model.listening, actions: [], label: (_, action) => action.id })
})

/** Where the built-in scene loads and saves its model. */
export class BindingStore extends Context.Service<BindingStore, {
  readonly load: Effect.Effect<readonly Binding[]>
  readonly save: (bindings: readonly Binding[]) => Effect.Effect<void>
}>()("arcadekit/Input/BindingStore") {}
export declare const layerBindings: (options: { readonly key: string }) =>
  Layer.Layer<BindingStore, never, KeyValueStore.KeyValueStore>
