/**
 * A control is a named thing a player does. It is declared once, with its default sources,
 * by the feature that owns it. Scenes list the controls they respond to. Nobody binds per scene.
 */
import { Schema } from "effect"
import { Event, Message, Player } from "./unchanged.ts"
import type { AxisBinding, ButtonBinding, VectorBinding } from "../../../../../packages/arcadekit/src/input/bindings.ts"
import type { Vec2 } from "../../../../../packages/arcadekit/src/math/Vec2.ts"
import { Binding } from "../../../../../packages/arcadekit/src/input/profiles.ts"
import * as Scene from "./Scene.ts"

export { chord, delta, key, keys, mouse, pad, padAxis, padValue, pointer, stick, threshold, touch, touchAxis, wasd, wheel
} from "../../../../../packages/arcadekit/src/input/bindings.ts"
export { Binding }

/** Read as a number from -1 to 1. */
export interface Axis { readonly _tag: "Axis"; readonly id: string }
/** Read as a point in the unit disk. */
export interface Vector { readonly _tag: "Vector"; readonly id: string }
/** Read as held or not, and handled once per press by `press`. */
export interface Button { readonly _tag: "Button"; readonly id: string }
export type Control = Axis | Vector | Button
export type Group = Readonly<Record<string, Control>>
export type Value<C> = C extends Axis ? number : C extends Vector ? Vec2 : C extends Button ? boolean : never

/** Keyboard, mouse and touch sources belong to seat 0 unless wrapped. Each seat uses its own gamepad. */
export interface Seated<out B> { readonly seat: number; readonly source: B }
export declare function seat<const B extends Binding>(seat: number, source: B): Seated<B>

type Sources<B> = readonly [B | Seated<B>, ...(B | Seated<B>)[]]
type Unnamed<C extends Control> = Omit<C, "id">

/** The strongest source wins. */
export declare function axis(sources: Sources<AxisBinding>, options?: { readonly steps?: number }): Unnamed<Axis>
export declare function vector(sources: Sources<VectorBinding>, options?: { readonly steps?: number }): Unnamed<Vector>
/** Any source presses it. `repeat` presses again while held. No scene can capture a `global` button. */
export declare function button(sources: Sources<ButtonBinding>, options?: {
  readonly global?: true
  readonly repeat?: { readonly delay: number; readonly interval: number }
}): Unnamed<Button>

/** Name a group of controls. `Drive.steer.id` is `"Drive.steer"` on the wire, in recordings and in storage. */
export declare function controls<const N extends string, const C extends Readonly<Record<string, Unnamed<Control>>>>(
  name: N, group: C
): { readonly [K in keyof C & string]: Extract<Control, { readonly _tag: C[K]["_tag"] }> & { readonly id: `${N}.${K}` } }

// ── Rebinding is a scene ────────────────────────────────────────────────────

/** Bind this player's next physical input to the control, then persist it. */
export class Rebind extends Message.make("Rebind", { input: { control: Schema.String, player: Player.Id } }) {}
/** Return this player's controls to their defaults. */
export class Reset extends Message.make("Reset", { input: { player: Player.Id } }) {}
export class Rebound extends Event.make("Rebound", { control: Schema.String, player: Player.Id, binding: Binding }) {}

/** Provided by the host above every local scene. A simulation cannot name it, because it is local. */
export const Bindings = Scene.define({
  name: "Bindings",
  local: true,
  model: Schema.Struct({
    listening: Schema.NullOr(Schema.Struct({ control: Schema.String, player: Player.Id })),
    overrides: Schema.Record(Schema.String, Schema.Record(Schema.String, Binding))
  }),
  messages: [Rebind, Reset],
  events: [Rebound]
})

/** The text to show for a control, such as `"Space"` or `"Pad South"`. */
export declare function label(bindings: Scene.Model<typeof Bindings.spec>, control: Control, player: Player.Id): string
