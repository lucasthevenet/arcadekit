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

export const axis = (): Axis => Object.freeze({ _tag: "Axis" })
export const button = (): Button => Object.freeze({ _tag: "Button" })

/** Unspecified controls are neutral. A sampled input describes one entire tick. */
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
