import type { Bounds2 } from "../math/Bounds2.js"
import type { Bounds3 } from "../math/Bounds3.js"
import * as Spatial2D from "../spatial/Spatial2D.js"
import * as Spatial3D from "../spatial/Spatial3D.js"

export interface Entry<A, B = Bounds2> {
  readonly id: string
  readonly bounds: B
  readonly value: A
}

export interface Index<A, B = Bounds2> {
  readonly ids: readonly string[]
  readonly get: (id: string) => A
  readonly overlap: (bounds: B) => readonly string[]
}

function build<A, B>(entries: readonly Entry<A, B>[], bvh: (
  items: readonly { readonly entity: { index: number; generation: number }; readonly bounds: B }[]
) => { readonly overlap: (box: B) => readonly { readonly index: number }[] }): Index<A, B> {
  const values = new Map<string, A>()
  for (const { id, value } of entries) {
    if (!id.trim() || values.has(id)) throw new TypeError(`Invalid or duplicate region id ${id}`)
    values.set(id, value)
  }
  const names = entries.map(e => e.id)
  const index = bvh(entries.map(({ bounds }, index) => ({ entity: { index, generation: 1 }, bounds })))
  return Object.freeze({
    ids: Object.freeze([...names].sort()),
    get(id: string) {
      if (!values.has(id)) throw new RangeError(`Unknown region ${id}`)
      return values.get(id)!
    },
    overlap: (box: B) => Object.freeze(index.overlap(box).map(hit => names[hit.index]!).sort())
  })
}

export const make = <A>(entries: readonly Entry<A>[]) => build(entries, Spatial2D.bvh)
export const make3D = <A>(entries: readonly Entry<A, Bounds3>[]) => build(entries, Spatial3D.bvh)

/** Union of closed player bounds. Touching a boundary includes both sides. */
export function interest<A, B>(index: Index<A, B>, areas: readonly NoInfer<B>[]): readonly string[] {
  const ids = new Set<string>()
  for (const box of areas) for (const id of index.overlap(box)) ids.add(id)
  return Object.freeze([...ids].sort())
}
