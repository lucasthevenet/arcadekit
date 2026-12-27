import * as Schema from "effect/Schema"
import { type PointerButton, pointerButtons } from "./mouse.js"
import { axisIndex, buttonIndex, type PadAxis, type PadButton } from "./pads.js"

/** A physical source that is down or up. */
export type ButtonSource =
  | { readonly _tag: "Key"; readonly code: string }
  | { readonly _tag: "Pad"; readonly button: number }
  | {
    readonly _tag: "PointerDown"
    readonly device: PointerDevice
    readonly button: number
  }

/** A physical source that reads between -1 and 1. */
export type AxisSource =
  | { readonly _tag: "Keys"; readonly negative: string; readonly positive: string }
  | { readonly _tag: "PadAxis"; readonly axis: number; readonly deadZone?: number; readonly curve?: number }
  | { readonly _tag: "Pointer"; readonly axis: "x" | "y" }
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
 * const Sail = Input.actions("Sail", { Steer: Input.axis() })
 * const SailKeys = Input.bind(Sail, {
 *   Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.15, curve: 1.4 })]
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

/**
 * Where a pointer is on the picture, a surface that a view draws, from -1 to 1 with positive Y pointing down. A finger
 * counts while it is down. A mouse or a pen that leaves the picture stays where it was on it, so a button of the page
 * beside the game does not move the aim.
 *
 * For a control on the screen, such as a wheel or a stick, let an element hold the action: `h.hold(action)`.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Aim = Input.actions("Aim", { X: Input.axis(), Y: Input.axis() })
 * const AimKeys = Input.bind(Aim, { X: [Input.pointer("x")], Y: [Input.pointer("y")] })
 * ```
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export const pointer = (axis: "x" | "y"): AxisSource => Object.freeze({ _tag: "Pointer" as const, axis })

export interface PointerDownOptions {
  readonly device?: PointerDevice
}

/**
 * A mouse button, a pen or a finger that goes down on the picture, a surface that a view draws. It is held until the pointer
 * lifts. It is the left button of a mouse, unless you name another one: `pointerDown("Right")`. Read `pointer("x")` and
 * `pointer("y")` in the handler to learn where it landed.
 *
 * A pointer that goes down on HTML belongs to the page, so a button of the page that presses the same action is pressed
 * once. A page that draws no surface uses `on("click", action)` in a view.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Court = Input.actions("Court", { Turn: Input.button(), Aim: Input.button() })
 * const CourtKeys = Input.bind(Court, {
 *   Turn: [Input.key("Space"), Input.pointerDown()],
 *   Aim: [Input.pointerDown("Right")]
 * })
 * ```
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export function pointerDown(options?: PointerDownOptions): ButtonSource
export function pointerDown(button: PointerButton, options?: PointerDownOptions): ButtonSource
export function pointerDown(first: PointerButton | PointerDownOptions = {}, second: PointerDownOptions = {}): ButtonSource {
  const [name, options] = typeof first === "string" ? [first, second] : ["Left" as const, first]
  const button = pointerButtons.indexOf(name)
  if (button === -1) throw new TypeError(`Unknown button of a mouse ${name}`)
  const device = options.device ?? "any"
  if (!devices.includes(device)) throw new TypeError("Unknown pointing device " + String(device))
  return Object.freeze({ _tag: "PointerDown" as const, device, button })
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

/** A continuous value in [-1, 1]. The strongest source wins. */
export interface Axis {
  readonly _tag: "Axis"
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
  readonly repeat?: Repeat
}

export type Control = Axis | Button

/** What a view can press: a button as it is declared. */
export type Pressable = Action<string, Button>

export interface AxisOptions {
  /** Steps between zero and full deflection, so that frames stay small and compare exactly. */
  readonly steps?: number
}

export interface ButtonOptions {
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

/** Whether an axis can read this. */
export const isAxisSource = (source: Source): source is AxisSource =>
  source._tag === "Keys" || source._tag === "PadAxis" || source._tag === "Pointer" || source._tag === "Wheel"
/** Whether this is down or up. */
export const isButtonSource = (source: Source): source is ButtonSource =>
  source._tag === "Key" || source._tag === "Pad" || source._tag === "PointerDown"

/**
 * Declare a continuous control. `steps` quantizes it so that frames stay small and compare exactly. What drives it is in
 * `Input.bind`.
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export function axis(options: AxisOptions = {}): Axis {
  const quantization = steps(options.steps)
  return Object.freeze({ _tag: "Axis" as const, ...(quantization !== undefined && { steps: quantization }) })
}

/**
 * Declare a button. `repeat` presses it again while it is held. What drives it is in `Input.bind`.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Ui = Input.actions("Ui", { Up: Input.button() })
 * ```
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export function button(options?: ButtonOptions & { readonly global?: false }): Button<false>
export function button(options: ButtonOptions & { readonly global: true }): Button<true>
export function button({ repeat, global = false }: ButtonOptions = {}): Button<boolean> {
  const timing = repeat === true ? repeatDefault : repeat ? { ...repeatDefault, ...repeat } : undefined
  if (timing && ![timing.delay, timing.interval].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new RangeError("Invalid repeat timing")
  }
  return Object.freeze({ _tag: "Button" as const, global, ...(timing && { repeat: Object.freeze(timing) }) })
}

/** A named control. Its id is the wire, recording and persistence key. */
export interface Action<out Id extends string = string, out C extends Control = Control> {
  readonly id: Id
  readonly control: C
}

/** Actions declared together. `Sail.Steer` is an action, `Sail` is a group. */
export type Group = Readonly<Record<string, Action>>
/** The ids of the actions in a group. */
export type IdsOf<G> = G extends unknown ? { readonly [K in keyof G]: G[K] extends Action<infer Id> ? Id : never }[keyof G] : never

/**
 * Declare a feature's controls next to the feature: what a player can do, and not with which key. Each id is the group
 * name, a dot and the control name, so `Sail.Boost` reads the same in code, in a recording and in a saved binding.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * export const Sail = Input.actions("Sail", {
 *   Steer: Input.axis(),
 *   Boost: Input.button()
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function actions<const N extends string, const C extends Readonly<Record<string, Control>>>(
  name: N, controls: C
): { readonly [K in keyof C & string]: Action<`${N}.${K}`, C[K]> } {
  if (!name.trim() || name.includes(".")) throw new TypeError("Expected an action name without a dot")
  const entries = Object.entries(controls).map(([name_, control]) => {
    if (!kinds.includes(control?._tag)) throw new TypeError(`Invalid control ${name_}`)
    if (!name_.trim() || name_.includes(".")) throw new TypeError("Expected a control name without a dot")
    return [name_, Object.freeze({ id: `${name}.${name_}`, control })] as const
  })
  return Object.freeze(Object.fromEntries(entries)) as unknown as {
    readonly [K in keyof C & string]: Action<`${N}.${K}`, C[K]>
  }
}

const kinds: readonly (string | undefined)[] = ["Axis", "Button"] satisfies readonly Control["_tag"][]

/** What an action reads as: a number for an axis, whether it is down for a button. */
export type Value<A> = A extends Action<string, infer C> ? C extends Axis ? number : C extends Button ? boolean : never : never

/** The names of a group that are buttons. */
export type Buttons<G> = { [K in keyof G]: G[K] extends Action<string, Button> ? K : never }[keyof G]

/** The axes and buttons of a group under the names they are read by. */
export type Values<G> = { readonly [K in keyof G]: Value<G[K]> }

/** What can drive a control of this kind. */
export type SourceOf<C> = C extends Axis ? AxisSource : C extends Button ? ButtonSource : never

/** One action paired with the sources a seat drives it with. It is plain data, and what a page saves. */
export interface Binding {
  readonly action: string
  readonly sources: readonly Source[]
  /** The station this binding is for. Without one it is every seat's. */
  readonly seat?: number
}

const name = Schema.String.check(Schema.isNonEmpty())
const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** A control on the screen that was drawn with a zone. Without its zone it would be the whole picture, so it is not read. */
const gone = Schema.optionalKey(Schema.Never)

/** Persist bindings only. Declarations live in code. Every source a seat can be bound to is here. */
export const Source: Schema.Codec<Source> = Schema.Union([
  Schema.TaggedStruct("Key", { code: name }),
  Schema.TaggedStruct("Pad", { button: index }),
  Schema.TaggedStruct("PointerDown", {
    device: Schema.Literals(["any", "mouse", "touch", "pen"]),
    button: index,
    zone: gone
  }),
  Schema.TaggedStruct("Keys", { negative: name, positive: name }),
  Schema.TaggedStruct("PadAxis", {
    axis: index,
    deadZone: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThan(1))),
    curve: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0)))
  }),
  Schema.TaggedStruct("Pointer", { axis: Schema.Literals(["x", "y"]), zone: gone }),
  Schema.TaggedStruct("Wheel", { axis: Schema.Literals(["x", "y"]) })
])

export const Binding: Schema.Codec<Binding> = Schema.Struct({
  action: name,
  sources: Schema.Array(Source),
  seat: Schema.optionalKey(index)
})

/** What drives an action of a seat when its player changed nothing. */
export type Defaults = (action: Action, seat: number) => readonly Source[]

/** The sources a seat drives an action with: its binding if it has one, else the default for that seat. */
export function sourcesOf(defaults: Defaults, action: Action, seat: number, bindings: readonly Binding[] = []): readonly Source[] {
  const binding = bindings.find(entry => entry.action === action.id && entry.seat === seat) ??
    bindings.find(entry => entry.action === action.id && entry.seat === undefined)
  // A stored binding can outlive a control that changed kind. One where nothing fits any more would leave the action
  // without a key, and one that is empty means that.
  const fitting = binding?.sources.filter(drives(action.control))
  if (fitting && (fitting.length > 0 || binding!.sources.length === 0)) return fitting
  return defaults(action, seat)
}

/** Whether a source can drive a control. */
export const drives = (control: Control): (source: Source) => boolean => {
  switch (control._tag) {
    case "Axis": return isAxisSource
    case "Button": return isButtonSource
    default: {
      const never: never = control
      throw new TypeError(`Unknown control ${JSON.stringify(never)}`)
    }
  }
}
