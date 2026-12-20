import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as Vec2 from "../math/Vec2.js"

export interface Axis {
  readonly _tag: "Axis"
  readonly steps?: number
}

export interface Vector {
  readonly _tag: "Vector"
  readonly steps?: number
}

export interface Button {
  readonly _tag: "Button"
}

export type Controls = Readonly<Record<string, Axis | Button | Vector>>
type Value<C> = C extends Axis ? number : C extends Vector ? Vec2.Vec2 : boolean
type Sample<C extends Controls> = { readonly [K in keyof C]: Value<C[K]> }
type Encoded<C> = C extends Vector ? readonly [number, number] : Value<C>
type Wire<C extends Controls> = { readonly [K in keyof C]: Encoded<C[K]> }

export interface Layout<C extends Controls = Controls> {
  readonly controls: C
  readonly schema: Schema.Codec<Sample<C>, Wire<C>>
  readonly neutral: Sample<C>
  readonly Type: Sample<C>
  readonly Encoded: Wire<C>
}

export type State<L extends Layout> = Sample<L["controls"]>

function continuous<T extends "Axis" | "Vector">(_tag: T, steps?: number) {
  if (steps !== undefined && (!Number.isSafeInteger(steps) || steps < 1)) {
    throw new RangeError("Expected a positive safe integer for steps per direction")
  }
  return Object.freeze({ _tag, ...(steps !== undefined && { steps }) })
}

/**
 * A continuous control between -1 and 1. Set steps to quantize each side of zero.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const axis = (options?: { readonly steps?: number }): Axis => continuous("Axis", options?.steps)

/**
 * A two-dimensional control bounded to the unit disk.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const vector = (options?: { readonly steps?: number }): Vector => continuous("Vector", options?.steps)

/**
 * A held button with a neutral value of false.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const button = (): Button => Object.freeze({ _tag: "Button" })

function scalar(n: number, steps?: number) {
  const value = Math.max(-1, Math.min(1, n))
  return (steps ? Math.round(value * steps) / steps : value) || 0
}

function direction(x: number, y: number, steps?: number) {
  const max = Math.max(1, Math.abs(x), Math.abs(y))
  x /= max
  y /= max
  const length = Math.hypot(x, y)
  if (length > 1) {
    x /= length
    y /= length
    if (Math.hypot(x, y) > 1) {
      x *= 1 - Number.EPSILON
      y *= 1 - Number.EPSILON
    }
  }
  if (!steps) return Vec2.make(x || 0, y || 0)
  // Round to a point inside the disk so repeated encoding cannot change direction.
  let a = Math.round(x * steps), b = Math.round(y * steps)
  while (Math.hypot(a / steps, b / steps) > 1) {
    if (Math.abs(a) > Math.abs(b)) a -= Math.sign(a)
    else b -= Math.sign(b)
  }
  return Vec2.make(a / steps || 0, b / steps || 0)
}

function codec(control: Axis | Button | Vector) {
  if (control._tag === "Button") return Schema.Boolean
  const { steps } = control
  const component = steps ? Schema.Int : Schema.Finite
  const encode = (n: number) => steps ? Math.round(scalar(n, steps) * steps) : scalar(n)
  if (control._tag === "Axis") return component.pipe(Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transform(n => scalar(n / (steps ?? 1), steps)),
    encode: SchemaGetter.transform(encode)
  }))
  return Schema.Tuple([component, component]).pipe(Schema.decodeTo(Vec2.schema, {
    decode: SchemaGetter.transform(([x, y]) => direction(x / (steps ?? 1), y / (steps ?? 1), steps)),
    encode: SchemaGetter.transform(({ x, y }) => {
      const v = direction(x, y, steps)
      return [encode(v.x), encode(v.y)] as const
    })
  }))
}

/**
 * Define the controls, wire codec and neutral sample of one player.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Pilot = Input.layout({ move: Input.vector({ steps: 127 }), brake: Input.button() })
 * const resting: typeof Pilot.Type = Pilot.neutral
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function layout<const C extends Controls>(controls: C): Layout<C> {
  const fields = Object.entries(controls)
  const neutral = Object.freeze(Object.fromEntries(fields.map(([name, control]) =>
    [name, control._tag === "Vector" ? Vec2.zero : control._tag === "Button" ? false : 0])))
  const schema = Schema.Struct(Object.fromEntries(fields.map(([name, control]) => [name, codec(control)])))
  return Object.freeze({ controls: Object.freeze({ ...controls }), schema, neutral }) as unknown as Layout<C>
}

export const empty = layout({})

/**
 * Complete a partial sample, clamping and quantizing each supplied value.
 *
 * @category Sampling
 * @since 1.0.0-alpha.0
 */
export function sample<L extends Layout>(layout: L, values: Partial<State<L>> = {}): State<L> {
  if (typeof values !== "object" || !values || Array.isArray(values)) throw new TypeError("Invalid controls")
  const result = { ...layout.neutral }
  for (const [name, value] of Object.entries(values)) {
    if (!Object.hasOwn(layout.controls, name)) throw new TypeError(`Unknown input ${name}`)
    const control = layout.controls[name]!
    if (control._tag === "Axis" && typeof value === "number" && Number.isFinite(value)) {
      result[name] = scalar(value, control.steps)
    } else if (control._tag === "Button" && typeof value === "boolean") {
      result[name] = value
    } else if (control._tag === "Vector" && typeof value === "object" && value &&
      "x" in value && "y" in value && typeof value.x === "number" && typeof value.y === "number" &&
      Number.isFinite(value.x) && Number.isFinite(value.y) && Object.keys(value).length === 2) {
      result[name] = direction(value.x, value.y, control.steps)
    } else throw new TypeError(`Invalid value for ${name}`)
  }
  return Object.freeze(result) as State<L>
}
