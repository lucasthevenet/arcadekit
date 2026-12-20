import type { Axis, Layout, Vector } from "../Input.js"

export interface Keys {
  readonly _tag: "Keys"
  readonly negative: string
  readonly positive: string
}

export interface Key {
  readonly _tag: "Key"
  readonly code: string
}

/** Fractions of the surface measured from its top-left corner. */
export interface Zone {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

type Dimension = "x" | "y"
type PadButton = "South" | "East" | "West" | "North" | "LeftBumper" | "RightBumper" | "LeftTrigger" | "RightTrigger"
  | "Select" | "Start" | "LeftStick" | "RightStick" | "Up" | "Down" | "Left" | "Right" | "Home"
type PadAxis = "LeftX" | "LeftY" | "RightX" | "RightY"
const buttonsByName: Record<PadButton, number> = {
  South: 0, East: 1, West: 2, North: 3, LeftBumper: 4, RightBumper: 5, LeftTrigger: 6, RightTrigger: 7,
  Select: 8, Start: 9, LeftStick: 10, RightStick: 11, Up: 12, Down: 13, Left: 14, Right: 15, Home: 16
}
const axesByName: Record<PadAxis, number> = { LeftX: 0, LeftY: 1, RightX: 2, RightY: 3 }

export type ButtonBinding =
  | Key
  | { readonly _tag: "Mouse"; readonly mask: number }
  | { readonly _tag: "Touch"; readonly zone: Zone }
  | { readonly _tag: "PadButton"; readonly pad?: number; readonly index: number }
  | { readonly _tag: "Any" | "Chord"; readonly sources: readonly ButtonBinding[] }
  | { readonly _tag: "Threshold"; readonly source: AxisBinding; readonly at: number }

export type AxisBinding =
  | Keys
  | { readonly _tag: "Buttons"; readonly negative: ButtonBinding; readonly positive: ButtonBinding }
  | { readonly _tag: "Pointer"; readonly axis: Dimension }
  | { readonly _tag: "Delta" | "Wheel"; readonly axis: Dimension; readonly scale: number }
  | { readonly _tag: "TouchAxis"; readonly zone: Zone; readonly axis: Dimension }
  | { readonly _tag: "PadAxis" | "PadValue"; readonly pad?: number; readonly index: number }
  | { readonly _tag: "Strongest"; readonly sources: readonly AxisBinding[] }
  | { readonly _tag: "Analog"; readonly source: AxisBinding; readonly options: AnalogOptions }

export type VectorBinding =
  | { readonly _tag: "XY"; readonly x: AxisBinding; readonly y: AxisBinding }
  | { readonly _tag: "Radial"; readonly source: VectorBinding; readonly options: AnalogOptions }

type Source<C> = C extends Axis ? AxisBinding : C extends Vector ? VectorBinding : ButtonBinding
export type Bindings<L extends Layout> = {
  readonly [K in keyof L["controls"]]?: Source<L["controls"][K]> | null
}

function code(value: string) {
  if (!value.trim()) throw new TypeError("Expected a keyboard code")
  return value
}

/**
 * Map two physical keyboard codes to the negative and positive directions of an axis.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * export const bindings = { steer: Input.keys("ArrowLeft", "ArrowRight") }
 * ```
 *
 * @category Bindings
 * @since 1.0.0-alpha.0
 */
export const keys = (negative: string, positive: string): Keys =>
  Object.freeze({ _tag: "Keys", negative: code(negative), positive: code(positive) })
export const key = (value: string): Key => Object.freeze({ _tag: "Key", code: code(value) })
export const buttons = (negative: ButtonBinding, positive: ButtonBinding): AxisBinding =>
  Object.freeze({ _tag: "Buttons", negative, positive })
export const any = (first: ButtonBinding, ...rest: ButtonBinding[]): ButtonBinding =>
  Object.freeze({ _tag: "Any", sources: Object.freeze([first, ...rest]) })
export const chord = (first: ButtonBinding, second: ButtonBinding, ...rest: ButtonBinding[]): ButtonBinding =>
  Object.freeze({ _tag: "Chord", sources: Object.freeze([first, second, ...rest]) })

/** Largest absolute value wins. Ties keep the earlier source. */
export const strongest = (first: AxisBinding, ...rest: AxisBinding[]): AxisBinding =>
  Object.freeze({ _tag: "Strongest", sources: Object.freeze([first, ...rest]) })

function index(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid gamepad index")
  return value
}

function buttonIndex(button: PadButton | number) {
  return index(typeof button === "number" ? button : buttonsByName[button])
}

export const pad = (button: PadButton | number) =>
  Object.freeze({ _tag: "PadButton" as const, index: buttonIndex(button) })
export const padValue = (button: PadButton | number): AxisBinding =>
  Object.freeze({ _tag: "PadValue", index: buttonIndex(button) })
export const padAxis = (axis: PadAxis | number): AxisBinding =>
  Object.freeze({ _tag: "PadAxis", index: index(typeof axis === "number" ? axis : axesByName[axis]) })

/** The second argument selects the browser gamepad slot. Names use the standard mapping. */
export const gamepad = (button: PadButton | number, pad = 0): ButtonBinding =>
  Object.freeze({ _tag: "PadButton", pad: index(pad), index: buttonIndex(button) })
export const gamepadValue = (button: PadButton | number, pad = 0): AxisBinding =>
  Object.freeze({ _tag: "PadValue", pad: index(pad), index: buttonIndex(button) })
export const gamepadAxis = (axis: PadAxis | number, pad = 0): AxisBinding =>
  Object.freeze({ _tag: "PadAxis", pad: index(pad), index: index(typeof axis === "number" ? axis : axesByName[axis]) })

const masks = { left: 1, right: 2, middle: 4, back: 8, forward: 16 }
export const mouse = (button: keyof typeof masks = "left"): ButtonBinding =>
  Object.freeze({ _tag: "Mouse", mask: masks[button] })
/** Mouse or pen position from -1 to 1, with positive Y pointing down. */
export const pointer = (axis: Dimension): AxisBinding => Object.freeze({ _tag: "Pointer", axis })

function positive(n: number) {
  if (!Number.isFinite(n) || n <= 0) throw new RangeError("Expected a positive scale")
  return n
}

/** Accumulated movement or scroll in CSS pixels, divided by scale, for a single tick. */
export const delta = (axis: Dimension, scale = 100): AxisBinding =>
  Object.freeze({ _tag: "Delta", axis, scale: positive(scale) })
export const wheel = (axis: Dimension = "y", scale = 100): AxisBinding =>
  Object.freeze({ _tag: "Wheel", axis, scale: positive(scale) })

const whole: Zone = { x: 0, y: 0, width: 1, height: 1 }
function region({ x, y, width, height }: Zone) {
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
    x + width > 1 || y + height > 1) throw new RangeError("Invalid touch zone")
  return Object.freeze({ x, y, width, height })
}

/** A finger belongs to its starting zone until it lifts, even if it slides outside. */
export const touch = (zone: Zone = whole): ButtonBinding => Object.freeze({ _tag: "Touch", zone: region(zone) })
export const touchAxis = (axis: Dimension, zone: Zone = whole): AxisBinding =>
  Object.freeze({ _tag: "TouchAxis", axis, zone: region(zone) })

export interface AnalogOptions {
  readonly deadZone?: number
  /** Positive exponent applied to the magnitude after rescaling the dead zone. */
  readonly curve?: number
  readonly invert?: boolean
  /** Number of equal steps between zero and full deflection. */
  readonly quantize?: number
}

export const xy = (x: AxisBinding, y: AxisBinding): VectorBinding => Object.freeze({ _tag: "XY", x, y })
export const wasd = xy(keys("KeyA", "KeyD"), keys("KeyW", "KeyS"))
export const arrows = xy(keys("ArrowLeft", "ArrowRight"), keys("ArrowUp", "ArrowDown"))
export const stick = (side: "Left" | "Right"): VectorBinding =>
  xy(padAxis(side === "Left" ? "LeftX" : "RightX"), padAxis(side === "Left" ? "LeftY" : "RightY"))

export function analog(source: AxisBinding, options: AnalogOptions): AxisBinding
export function analog(source: VectorBinding, options: AnalogOptions): VectorBinding
export function analog(source: AxisBinding | VectorBinding, options: AnalogOptions): AxisBinding | VectorBinding {
  const { deadZone = 0, curve = 1, quantize = 1 } = options
  if (!Number.isFinite(deadZone) || deadZone < 0 || deadZone >= 1) throw new RangeError("Invalid dead zone")
  if (!Number.isFinite(curve) || curve <= 0) throw new RangeError("Invalid response curve")
  if (!Number.isSafeInteger(quantize) || quantize < 1) throw new RangeError("Invalid quantization")
  if (source._tag === "XY" || source._tag === "Radial") {
    return Object.freeze({ _tag: "Radial", source, options: Object.freeze({ ...options }) })
  }
  return Object.freeze({ _tag: "Analog", source, options: Object.freeze({ ...options }) })
}

/** A negative threshold tests the negative direction. */
export function threshold(source: AxisBinding, at = 0.5): ButtonBinding {
  if (!Number.isFinite(at) || at === 0 || Math.abs(at) > 1) throw new RangeError("Invalid threshold")
  return Object.freeze({ _tag: "Threshold", source, at })
}

export interface Trigger<C> {
  readonly when: "press" | "release" | { readonly delay: number; readonly interval: number }
  readonly source: ButtonBinding
  readonly command: C | ((device: { readonly gamepad: number }) => C)
}

export function press<const C>(source: ReturnType<typeof pad>, command: (device: { readonly gamepad: number }) => C): Trigger<C>
export function press<const C>(source: ButtonBinding, command: C): Trigger<C>
export function press<C>(source: ButtonBinding, command: Trigger<C>["command"]): Trigger<C> {
  return Object.freeze({ when: "press", source, command })
}
export const release = <const C>(source: ButtonBinding, command: C): Trigger<C> =>
  Object.freeze({ when: "release", source, command })

/** Fire on press, then after delay ticks and every interval ticks while held. */
export function repeat<const C>(
  source: ButtonBinding, command: C, { delay, interval }: { readonly delay: number; readonly interval: number }
): Trigger<C> {
  if (![delay, interval].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid repeat timing")
  return Object.freeze({ when: Object.freeze({ delay, interval }), source, command })
}

export interface Mapping<L extends Layout, C = never> {
  readonly bindings?: Bindings<L>
  /** Keyboard shorthand for press(key(code), command). */
  readonly onPress?: Readonly<Record<string, C>>
  readonly triggers?: readonly Trigger<C>[]
}
