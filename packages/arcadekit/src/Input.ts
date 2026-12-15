export * from "./input/bindings.js"
export * from "./input/controller.js"
export * from "./input/seats.js"

export interface Axis {
  readonly _tag: "Axis"
}

export interface Button {
  readonly _tag: "Button"
}

export type Layout = Readonly<Record<string, Axis | Button>>

type Value<C> = C extends Axis ? number : boolean
export type State<L extends Layout> = { readonly [K in keyof L]: Value<L[K]> }

/**
 * Declare a continuous control ranging from −1 to 1. Its neutral value is zero.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const axis = (): Axis => Object.freeze({ _tag: "Axis" })
/**
 * Declare a held button with a neutral value of `false`.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const button = (): Button => Object.freeze({ _tag: "Button" })

/**
 * Build the complete input for one tick. Omitted controls are neutral. Unknown controls and out-of-range values throw a `TypeError`.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const layout = { steer: Input.axis(), brake: Input.button() }
 * const sample = Input.sample(layout, { steer: -0.5 })
 * console.log(sample.brake) // false
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.0
 */
export function sample<L extends Layout>(layout: L, values: Partial<State<L>> = {}): State<L> {
  for (const name of Object.keys(values)) {
    if (!Object.hasOwn(layout, name)) throw new TypeError(`Unknown input ${name}`)
  }
  const entries = Object.entries(layout).map(([name, control]) => {
    const axis = control._tag === "Axis"
    const value = Object.hasOwn(values, name) ? values[name] : axis ? 0 : false
    if (axis ? typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1 : typeof value !== "boolean") {
      throw new TypeError(`Invalid value for ${name}`)
    }
    return [name, value]
  })
  return Object.freeze(Object.fromEntries(entries)) as State<L>
}
