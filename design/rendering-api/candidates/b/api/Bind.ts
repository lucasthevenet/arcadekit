import type { Schema } from "effect"

/** Physical sources. The constructors and codecs are today's `Input.key`, `Input.padAxis`, `Input.any` and so on. */
export interface Button { readonly _tag: "Key" | "PadButton" | "Mouse" | "Touch" | "Any" | "Chord" | "Threshold" }
export interface Axis { readonly _tag: "Keys" | "PadAxis" | "PadValue" | "Pointer" | "Strongest" }
export interface Vector { readonly _tag: "XY" | "Radial" }

export declare const Button: Schema.Codec<Button>
export declare const Axis: Schema.Codec<Axis>
export declare const Vector: Schema.Codec<Vector>

export declare const key: (code: string) => Button
export declare const pad: (button: "South" | "East" | "West" | "North" | "Start" | "Select" | "Up" | "Down") => Button
export declare const any: (first: Button, ...rest: readonly Button[]) => Button

export declare const keys: (negative: string, positive: string) => Axis
export declare const padAxis: (axis: "LeftX" | "LeftY" | "RightX" | "RightY") => Axis
export declare const padValue: (button: "LeftTrigger" | "RightTrigger") => Axis
export declare const strongest: (first: Axis, ...rest: readonly Axis[]) => Axis

export declare const xy: (x: Axis, y: Axis) => Vector
