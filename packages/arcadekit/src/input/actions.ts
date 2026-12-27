import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { type PointerButton, pointerButtons } from "./mouse.js"
import { axisIndex, buttonIndex, type PadAxis, type PadButton } from "./pads.js"

/**
 * A region of the surface, in fractions of its width and height from the top left. An on-screen control is a press or an axis that only answers inside its own part of the surface.
 */
export interface Zone {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A physical source that is down or up. */
export type ButtonSource =
  | { readonly _tag: "Key"; readonly code: string }
  | { readonly _tag: "Pad"; readonly button: number }
  | {
    readonly _tag: "PointerDown"
    readonly device: PointerDevice
    readonly button: number
    readonly zone?: Zone
    /** Only while the pointer is over a renderer surface, and read in that surface's own fractions. */
    readonly surface?: true
  }

/** A physical source that reads between -1 and 1. */
export type AxisSource =
  | { readonly _tag: "Keys"; readonly negative: string; readonly positive: string }
  | { readonly _tag: "PadAxis"; readonly axis: number; readonly deadZone?: number; readonly curve?: number }
  | {
    readonly _tag: "Pointer"
    readonly axis: "x" | "y"
    readonly zone?: Zone
    readonly surface?: true
    /** Only a pointer that went down in the zone, and never a mouse or pen that rests there. */
    readonly hover?: false
  }
  | { readonly _tag: "Wheel"; readonly axis: "x" | "y" }

export type Source = ButtonSource | AxisSource

/** A key of the keyboard: a button of its own, or one end of an axis of two keys. */
export type KeySource = Extract<ButtonSource, { readonly _tag: "Key" }>

/** A stick of a gamepad. */
export type StickSource = Extract<AxisSource, { readonly _tag: "PadAxis" }>

/** Which pointing devices a press listens to. `any` covers a mouse, a pen and a touch alike. */
export type PointerDevice = "any" | "mouse" | "touch" | "pen"

export type { PointerButton }

const devices: readonly PointerDevice[] = ["any", "mouse", "touch", "pen"]

function code(value: string) {
  if (!value.trim()) throw new TypeError("Expected a keyboard code")
  return value
}

/**
 * A keyboard key, read from the document rather than from a focused element.
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export const key = (value: string): KeySource => Object.freeze({ _tag: "Key" as const, code: code(value) })

/**
 * A gamepad button by its standard name or index.
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export function pad(button: PadButton | number): ButtonSource {
  return Object.freeze({ _tag: "Pad" as const, button: buttonIndex(button) })
}

/**
 * Two keyboard keys as the negative and positive directions of an axis.
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export const keys = (negative: string, positive: string): AxisSource =>
  Object.freeze({ _tag: "Keys" as const, negative: code(negative), positive: code(positive) })

/** How one stick answers. Shaping happens when the device is sampled, so a frame carries the shaped value. */
export interface StickOptions {
  /**
   * How far the stick may rest from its center and still read 0, from 0 up to but not including 1. Outside it the
   * value starts again from 0. A worn stick rarely returns to its exact center, so give a stick that steers one.
   */
  readonly deadZone?: number
  /** The exponent of the response. Above 1 it softens small movements, and full deflection stays full. */
  readonly curve?: number
}

/**
 * A gamepad stick or trigger axis by its standard name or index.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Sail = Input.actions("Sail", {
 *   Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.15, curve: 1.4 })])
 * })
 * ```
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export function padAxis(axis: PadAxis | number, options: StickOptions = {}): StickSource {
  const { deadZone = 0, curve = 1 } = options
  if (!Number.isFinite(deadZone) || deadZone < 0 || deadZone >= 1) throw new RangeError("Invalid dead zone")
  if (!Number.isFinite(curve) || curve <= 0) throw new RangeError("Invalid response curve")
  return Object.freeze({
    _tag: "PadAxis" as const, axis: axisIndex(axis), ...(deadZone !== 0 && { deadZone }), ...(curve !== 1 && { curve })
  })
}

function region(zone: Zone | undefined) {
  if (zone === undefined) return undefined
  const { x, y, width, height } = zone
  if (![x, y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ||
    ![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 1) ||
    x + width > 1.0000001 || y + height > 1.0000001) {
    throw new RangeError("A zone is a region of the surface, in fractions from its top left")
  }
  return Object.freeze({ x, y, width, height })
}

/**
 * Mouse or pen position from -1 to 1, with positive Y pointing down. Given a `zone`, it is the position inside that
 * region only, and a finger down in the region moves it too, which is how an on-screen control reads.
 *
 * With `surface`, it is the position inside the renderer surface under the pointer instead of inside the whole
 * mounted element, and it reads 0 while the pointer is over none. A view that draws a map on a canvas reads a cell
 * from it without knowing where the page put that canvas.
 *
 * With `hover: false`, an axis with a `zone` reads 0 until a finger, or a mouse or pen button, goes down in the zone.
 * It then follows that pointer until it lifts.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const left = { x: 0, y: 0, width: 0.5, height: 1 }
 * const Lane = Input.actions("Lane", {
 *   Paddle: Input.axis([Input.pointer("x", { zone: left })]),
 *   Stick: Input.axis([Input.pointer("x", { zone: left, hover: false })])
 * })
 * ```
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export const pointer = (
  axis: "x" | "y", options: { readonly zone?: Zone; readonly surface?: boolean; readonly hover?: boolean } = {}
): AxisSource => {
  const zone = region(options.zone)
  if (zone && options.surface) throw new TypeError("A zone of a surface is not a region of the mounted element")
  if (!zone && options.hover === false) throw new TypeError("A pointer that ignores hovering needs a zone")
  return Object.freeze({
    _tag: "Pointer" as const, axis, ...(zone && { zone }), ...(options.surface && { surface: true as const }),
    ...(options.hover === false && { hover: false as const })
  })
}

export interface ClickOptions {
  readonly device?: PointerDevice
  readonly zone?: Zone
  /** Only a click that landed on a renderer surface, so that a click on a map is not one on the chrome. */
  readonly surface?: boolean
}

/**
 * A click, a pen tap or a finger on a surface that a view draws. It counts when the pointer goes down, and it is held
 * until the pointer lifts. It is the left button of a mouse, unless you name another one: `click("Right")`. Read `pointer("x")` and `pointer("y")` in the handler to learn where it landed.
 *
 * A pointer that goes down on HTML belongs to the page, so a button of the page that presses the same action is pressed
 * once. A page that draws no surface uses `on("click", action)` in a view.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Court = Input.actions("Court", {
 *   Turn: Input.button([Input.key("Space"), Input.click()]),
 *   Aim: Input.button([Input.click("Right")])
 * })
 * ```
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export function click(options?: ClickOptions): ButtonSource
export function click(button: PointerButton, options?: ClickOptions): ButtonSource
export function click(first: PointerButton | ClickOptions = {}, second: ClickOptions = {}): ButtonSource {
  const [name, options] = typeof first === "string" ? [first, second] : ["Left" as const, first]
  const button = pointerButtons.indexOf(name)
  if (button === -1) throw new TypeError(`Unknown button of a mouse ${name}`)
  const device = options.device ?? "any"
  if (!devices.includes(device)) throw new TypeError("Unknown pointing device " + String(device))
  const zone = region(options.zone)
  if (zone && options.surface) throw new TypeError("A zone of a surface is not a region of the mounted element")
  return Object.freeze({
    _tag: "PointerDown" as const, device, button, ...(zone && { zone }),
    ...(options.surface && { surface: true as const })
  })
}

/**
 * One axis of the scroll wheel over a surface that a view draws, as the notches turned since the previous tick, clamped
 * to -1..1. One notch of a typical wheel is a full step. Over HTML, a wheel belongs to the page.
 *
 * Every other source says where an axis is, and a wheel says how far it went. So a session counts a turn once, like a
 * press: a tick it skips hands the turn to the next one, and a tick it predicts does not repeat it.
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export const wheel = (axis: "x" | "y"): AxisSource => Object.freeze({ _tag: "Wheel" as const, axis })

/** Extra presses while a button is held, measured in ticks. */
export interface Repeat {
  readonly delay: number
  readonly interval: number
}

/** The first extra press lands 20 ticks after the press, then one every 6 ticks. At 60 Hz that is 333 ms, then 100 ms. */
export const repeatDefault: Repeat = Object.freeze({ delay: 20, interval: 6 })

interface Defaults<S> {
  /** Replacement defaults for a seat, for two players sharing one keyboard. Other seats use `sources`. */
  readonly seats?: Readonly<Record<number, readonly S[]>>
}

/** A continuous value in [-1, 1]. The strongest source wins. */
export interface Axis {
  readonly _tag: "Axis"
  readonly sources: readonly AxisSource[]
  readonly seats: Readonly<Record<number, readonly AxisSource[]>>
  /** Steps between zero and full deflection. Without it the value is continuous. */
  readonly steps?: number
}

/**
 * A button. A frame carries it as `{ held, pressed }`, with the press found when the device is sampled.
 * A global button reaches every node that listens to it, and no node can capture it.
 */
export interface Button<out Global extends boolean = boolean> {
  readonly _tag: "Button"
  readonly global: Global
  readonly sources: readonly ButtonSource[]
  readonly seats: Readonly<Record<number, readonly ButtonSource[]>>
  readonly repeat?: Repeat
}

/**
 * Something a player picks that comes with data, such as the card they played. No device drives it: a view raises it,
 * or a node of the page does. A frame carries every choice of the tick, in the order they were made.
 */
export interface Choice<out A = unknown, in In = never> {
  readonly _tag: "Choice"
  /** What a node that handles the choice receives, and how a frame carries it. */
  readonly schema: Schema.Codec<A, Schema.Json>
  /** The data as a frame carries it. Data that does not fit the schema throws here, where the choice is made. */
  readonly encode: (data: In) => Schema.Json
}

export type Control = Axis | Button | Choice

/** A choice somebody made, with its data. Calling a declared choice gives one. */
export interface Chosen {
  readonly id: string
  readonly data: Schema.Json
}

/** Input that no device made: a button as it is declared, or a choice with its data. */
export type Pressable = Action<string, Button> | Chosen

export interface AxisOptions extends Defaults<AxisSource> {
  readonly steps?: number
}

export interface ButtonOptions extends Defaults<ButtonSource> {
  /** `true` for `repeatDefault`, or the delay and interval to use instead. */
  readonly repeat?: boolean | { readonly delay?: number; readonly interval?: number }
  readonly global?: boolean
}

function steps(value: number | undefined) {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError("Expected a positive safe integer for steps")
  }
  return value
}

function seatDefaults<S extends Source>(value: Readonly<Record<number, readonly S[]>> | undefined, of: (source: S) => boolean) {
  const entries = Object.entries(value ?? {}).map(([seat, sources]) => {
    const index = Number(seat)
    if (!Number.isSafeInteger(index) || index < 0) throw new RangeError("Invalid seat")
    if (!sources.every(of)) throw new TypeError("Source of the wrong kind for this control")
    return [index, Object.freeze([...sources])] as const
  })
  return Object.freeze(Object.fromEntries(entries)) as Readonly<Record<number, readonly S[]>>
}

const isAxisSource = (source: Source): source is AxisSource =>
  source._tag === "Keys" || source._tag === "PadAxis" || source._tag === "Pointer" || source._tag === "Wheel"
const isButtonSource = (source: Source): source is ButtonSource =>
  source._tag === "Key" || source._tag === "Pad" || source._tag === "PointerDown"

/**
 * Declare a continuous control. `steps` quantizes it so that frames stay small and compare exactly.
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export function axis(sources: readonly AxisSource[], options: AxisOptions = {}): Axis {
  if (!sources.every(isAxisSource)) throw new TypeError("Expected axis sources")
  const quantization = steps(options.steps)
  return Object.freeze({
    _tag: "Axis" as const, sources: Object.freeze([...sources]),
    seats: seatDefaults(options.seats, isAxisSource),
    ...(quantization !== undefined && { steps: quantization })
  })
}

/**
 * Declare a button. `repeat` presses it again while it is held. A button without sources is pressed by a view only.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Ui = Input.actions("Ui", { Up: Input.button([Input.key("ArrowUp")], { repeat: true }) })
 * ```
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export function button(sources?: readonly ButtonSource[], options?: ButtonOptions & { readonly global?: false }): Button<false>
export function button(sources: readonly ButtonSource[], options: ButtonOptions & { readonly global: true }): Button<true>
export function button(sources: readonly ButtonSource[] = [], options: ButtonOptions = {}): Button<boolean> {
  if (!sources.every(isButtonSource)) throw new TypeError("Expected button sources")
  const { repeat } = options
  const timing = repeat === true ? repeatDefault : repeat ? { ...repeatDefault, ...repeat } : undefined
  if (timing && ![timing.delay, timing.interval].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new RangeError("Invalid repeat timing")
  }
  return Object.freeze({
    _tag: "Button" as const, global: options.global === true, sources: Object.freeze([...sources]),
    seats: seatDefaults(options.seats, isButtonSource),
    ...(timing && { repeat: Object.freeze(timing) })
  })
}

/**
 * Declare a choice: input that carries data, such as the slot of an item or the cell of a board. Call the declared
 * action with the data to raise it.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Input } from "arcadekit"
 *
 * export const Bag = Input.actions("Bag", {
 *   Close: Input.button([Input.key("Escape")]),
 *   Use: Input.choice({ slot: Schema.Int })
 * })
 *
 * export const used = Bag.Use({ slot: 2 })
 * ```
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export function choice<const F extends Schema.Struct.Fields>(
  fields: F
): Choice<Schema.Struct<F>["Type"], Schema.Struct<F>["~type.make.in"]> {
  const struct = Schema.Struct(fields)
  const schema = Schema.toCodecJson(struct) as unknown as Schema.Codec<Schema.Struct<F>["Type"], Schema.Json>
  const encode = Schema.encodeSync(schema, { onExcessProperty: "error" })
  return Object.freeze({
    _tag: "Choice" as const, schema, encode: (data: Schema.Struct<F>["~type.make.in"]) => freeze(encode(struct.make(data)))
  })
}

/** A named control. Its id is the wire, recording and persistence key. */
export interface Action<out Id extends string = string, out C extends Control = Control> {
  readonly id: Id
  readonly control: C
}

/** An action as `actions` declares it. A choice can also be called with its data. */
export type Declared<Id extends string, C extends Control> = Action<Id, C> & (
  C extends Choice<unknown, infer In> ? (...data: {} extends In ? [data?: In] : [data: In]) => Chosen : unknown
)

/** Actions declared together. `Sail.Steer` is an action, `Sail` is a group. */
export type Group = Readonly<Record<string, Action>>
/** The ids of the actions in a group. */
export type IdsOf<G> = G extends unknown ? { readonly [K in keyof G]: G[K] extends Action<infer Id> ? Id : never }[keyof G] : never

/**
 * Declare a feature's controls next to the feature. Each id is the group name, a dot and the control name, so
 * `Sail.Boost` reads the same in code, in a recording and in a saved binding.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * export const Sail = Input.actions("Sail", {
 *   Steer: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 127 }),
 *   Boost: Input.button([Input.key("Space")])
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function actions<const N extends string, const C extends Readonly<Record<string, Control>>>(
  name: N, controls: C
): { readonly [K in keyof C & string]: Declared<`${N}.${K}`, C[K]> } {
  if (!name.trim() || name.includes(".")) throw new TypeError("Expected an action name without a dot")
  const entries = Object.entries(controls).map(([name_, control]) => {
    if (!kinds.includes(control?._tag)) throw new TypeError(`Invalid control ${name_}`)
    if (!name_.trim() || name_.includes(".")) throw new TypeError("Expected a control name without a dot")
    const action = { id: `${name}.${name_}`, control }
    return [name_, Object.freeze(control._tag === "Choice" ? made(action.id, control) : action)] as const
  })
  return Object.freeze(Object.fromEntries(entries)) as unknown as {
    readonly [K in keyof C & string]: Declared<`${N}.${K}`, C[K]>
  }
}

const kinds: readonly (string | undefined)[] = ["Axis", "Button", "Choice"] satisfies readonly Control["_tag"][]

/** A choice as an action that makes one when it is called. */
const made = (id: string, control: Choice) =>
  Object.assign((data: unknown = {}): Chosen => Object.freeze({ id, data: control.encode(data as never) }), { id, control })

/** What an action reads as: a number for an axis, whether it is down for a button. A choice is handled, not read. */
export type Value<A> = A extends Action<string, infer C> ? C extends Axis ? number : C extends Button ? boolean : never : never

/** The names of a group that are buttons. */
export type Buttons<G> = { [K in keyof G]: G[K] extends Action<string, Button> ? K : never }[keyof G]

/** The names of a group that are choices. */
export type Choices<G> = { [K in keyof G]: G[K] extends Action<string, Choice> ? K : never }[keyof G]

/** The axes and buttons of a group under the names they are read by. */
export type Values<G> = { readonly [K in Exclude<keyof G, Choices<G>>]: Value<G[K]> }

/** The data a choice carries. */
export type DataOf<A> = A extends Action<string, Choice<infer D>> ? D : never

type Capturable = Action<string, Axis | Button<false> | Choice>

/** What a node keeps for itself and the nodes below it. A global action is not capturable, and `"all"` does not include it. */
export type Captures = "all" | readonly (Capturable | Readonly<Record<string, Capturable>>)[]

type SourceOf<C> = C extends Axis ? AxisSource : C extends Button ? ButtonSource : never

/** One action paired with the sources a seat drives it with. */
export interface Binding {
  readonly action: string
  readonly sources: readonly Source[]
  /** The station this binding is for. Without one it is every seat's. */
  readonly seat?: number
}

/**
 * Pair an action with sources of the matching kind, replacing its declared defaults.
 *
 * @category Bindings
 * @since 1.0.0-alpha.3
 */
export function bind<C extends Control>(
  action: Action<string, C>, ...sources: readonly SourceOf<NoInfer<C>>[]
): Binding {
  return Object.freeze({ action: action.id, sources: Object.freeze([...sources]) as readonly Source[] })
}

const name = Schema.String.check(Schema.isNonEmpty())
const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const fraction = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1))
const Region = Schema.Struct({ x: fraction, y: fraction, width: fraction, height: fraction })

/** Persist bindings only. Declarations live in code. Every source a seat can be bound to is here. */
export const Source: Schema.Codec<Source> = Schema.Union([
  Schema.TaggedStruct("Key", { code: name }),
  Schema.TaggedStruct("Pad", { button: index }),
  Schema.TaggedStruct("PointerDown", {
    device: Schema.Literals(["any", "mouse", "touch", "pen"]),
    button: index,
    zone: Schema.optionalKey(Region),
    surface: Schema.optionalKey(Schema.Literal(true))
  }),
  Schema.TaggedStruct("Keys", { negative: name, positive: name }),
  Schema.TaggedStruct("PadAxis", {
    axis: index,
    deadZone: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThan(1))),
    curve: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0)))
  }),
  Schema.TaggedStruct("Pointer", {
    axis: Schema.Literals(["x", "y"]), zone: Schema.optionalKey(Region),
    surface: Schema.optionalKey(Schema.Literal(true)), hover: Schema.optionalKey(Schema.Literal(false))
  }),
  Schema.TaggedStruct("Wheel", { axis: Schema.Literals(["x", "y"]) })
])

export const Binding: Schema.Codec<Binding> = Schema.Struct({
  action: name,
  sources: Schema.Array(Source),
  seat: Schema.optionalKey(index)
})

/**
 * The sources a seat drives an action with: its binding if it has one, else the declared default for that seat. No
 * device makes a choice, so it has none.
 */
export function sourcesOf(action: Action, seat: number, bindings: readonly Binding[] = []): readonly Source[] {
  if (action.control._tag === "Choice") return []
  const binding = bindings.find(entry => entry.action === action.id && entry.seat === seat) ??
    bindings.find(entry => entry.action === action.id && entry.seat === undefined)
  const kind = action.control._tag === "Axis" ? isAxisSource : isButtonSource
  // A stored binding can outlive a control that changed kind. One where nothing fits any more would leave the action
  // without a key, and one that is empty means that.
  const fitting = binding?.sources.filter(kind)
  if (fitting && (fitting.length > 0 || binding!.sources.length === 0)) return fitting
  return action.control.seats[seat] ?? action.control.sources
}
