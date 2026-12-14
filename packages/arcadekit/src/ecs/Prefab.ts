import type * as Component from "./Component.js"

export type Layout<C extends Component.Any = Component.Any> = Readonly<Record<string, C>>
export interface Prefab<L extends Layout = Layout> {
  readonly name: string
  readonly components: L
}

type Values<L extends Layout> = {
  readonly [K in keyof L as L[K] extends Component.Tag ? never : K]: Component.Data<L[K]>
}
export type Props<L extends Layout> = keyof Values<L> extends never ? Record<string, never> : Values<L>

/** Tags in the layout are attached automatically. */
export function make<const L extends Layout>(name: string, components: L): Prefab<L> {
  if (!name.trim()) throw new TypeError("Expected a prefab name")
  const list = Object.values(components)
  if (new Set(list).size !== list.length) throw new TypeError(`Duplicate component in ${name}`)
  return Object.freeze({ name, components: Object.freeze({ ...components }) })
}
