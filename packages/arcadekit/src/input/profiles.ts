import * as Schema from "effect/Schema"
import type { AxisBinding, Bindings, ButtonBinding, Mapping, VectorBinding } from "./bindings.js"
import type { Layout } from "./layout.js"
import { freeze } from "../internal/data.js"

const code = Schema.String.check(Schema.isNonEmpty(), Schema.isTrimmed())
const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Finite.check(Schema.isGreaterThan(0))
const dimension = Schema.Literals(["x", "y"])
const zone = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, width: positive, height: positive }).check(
  Schema.makeFilter(z => z.x >= 0 && z.y >= 0 && z.x + z.width <= 1 && z.y + z.height <= 1)
)
const options = Schema.Struct({
  deadZone: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThan(1))),
  curve: Schema.optionalKey(positive), invert: Schema.optionalKey(Schema.Boolean),
  quantize: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0)))
})

const button: Schema.Codec<ButtonBinding> = Schema.suspend(() => Schema.Union([
  Schema.TaggedStruct("Key", { code }),
  Schema.TaggedStruct("Mouse", { mask: Schema.Literals([1, 2, 4, 8, 16]) }),
  Schema.TaggedStruct("Touch", { zone }),
  Schema.TaggedStruct("PadButton", { index }),
  Schema.TaggedStruct("Any", { sources: Schema.NonEmptyArray(button) }),
  Schema.TaggedStruct("Chord", { sources: Schema.Array(button).check(Schema.isMinLength(2)) }),
  Schema.TaggedStruct("Threshold", {
    source: axis, at: Schema.Finite.check(Schema.makeFilter(n => n !== 0 && Math.abs(n) <= 1))
  })
]))
const axis: Schema.Codec<AxisBinding> = Schema.suspend(() => Schema.Union([
  Schema.TaggedStruct("Keys", { negative: code, positive: code }),
  Schema.TaggedStruct("Buttons", { negative: button, positive: button }),
  Schema.TaggedStruct("Pointer", { axis: dimension }),
  Schema.TaggedStruct("Delta", { axis: dimension, scale: positive }),
  Schema.TaggedStruct("Wheel", { axis: dimension, scale: positive }),
  Schema.TaggedStruct("TouchAxis", { zone, axis: dimension }),
  Schema.TaggedStruct("PadAxis", { index }),
  Schema.TaggedStruct("PadValue", { index }),
  Schema.TaggedStruct("Strongest", { sources: Schema.NonEmptyArray(axis) }),
  Schema.TaggedStruct("Analog", { source: axis, options })
]))
const vector: Schema.Codec<VectorBinding> = Schema.suspend(() => Schema.Union([
  Schema.TaggedStruct("XY", { x: axis, y: axis }),
  Schema.TaggedStruct("Radial", { source: vector, options })
]))

/** Persist binding patches only. Commands and device ownership belong to the running application. */
export const Binding = Schema.Union([axis, button, vector])
export type Binding = typeof Binding.Type

export interface Profile<L extends Layout, C = never> extends Mapping<L, C> {
  readonly name: string
  readonly controls: L["controls"]
  readonly seat?: number
  readonly gamepad?: number
}
export type Entry<L extends Layout, C> = Omit<Profile<L, C>, "controls"> & { readonly controls?: L["controls"] }
export type Profiles<L extends Layout, C> = readonly (Entry<L, C> | false | null | undefined)[]

const codecs = { Axis: Schema.is(axis), Vector: Schema.is(vector), Button: Schema.is(button) }

/** Bind physical sources to one player's controls, independently of seat and gamepad. */
export function profile<const L extends Layout, const C = never>(
  layout: L, options: Mapping<NoInfer<L>, C> & { readonly name: string }
): Profile<L, C> {
  return make<L, C>(layout.controls, options)
}

function make<L extends Layout, C>(controls: L["controls"], options: Mapping<L, C> & { readonly name: string }): Profile<L, C> {
  if (!options.name.trim()) throw new TypeError("Expected a profile name")
  for (const [name, source] of Object.entries(options.bindings ?? {})) {
    const control = controls[name]
    if (!Object.hasOwn(controls, name) || (source !== null && !codecs[control!._tag](source))) {
      throw new TypeError("Invalid binding for " + name)
    }
  }
  return Object.freeze({
    ...options, controls,
    ...(options.bindings && { bindings: freeze({ ...options.bindings }) }),
    ...(options.triggers && { triggers: Object.freeze([...options.triggers]) }),
    ...(options.onPress && { onPress: Object.freeze({ ...options.onPress }) })
  })
}

/** Pair a profile with a local seat or a specific physical gamepad. */
export function pair<L extends Layout, C>(
  source: Profile<L, C>, options: { readonly seat?: number; readonly gamepad?: number }
): Profile<L, C> {
  for (const value of [options.seat, options.gamepad]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new RangeError("Invalid device or seat")
  }
  return Object.freeze({ ...source, ...options })
}

/** Return a new profile with the supplied bindings replaced. Use null to disable a control. */
export function rebind<L extends Layout, C>(source: Profile<L, C>, patch: Bindings<NoInfer<L>>): Profile<L, C> {
  return make<L, C>(source.controls, {
    ...source, bindings: { ...source.bindings, ...patch } as Bindings<L>
  })
}
