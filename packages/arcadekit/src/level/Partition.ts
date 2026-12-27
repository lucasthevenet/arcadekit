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
  ids: readonly string[], bounds: (id: string) => B
) => { readonly overlap: (box: B) => readonly string[] }): Index<A, B> {
  const known = new Map<string, Entry<A, B>>()
  for (const entry of entries) {
    const { id } = entry
    if (!id.trim() || known.has(id)) throw new TypeError(`Invalid or duplicate region id ${id}`)
    known.set(id, entry)
  }
  const ids = Object.freeze([...known.keys()].sort()), index = bvh(ids, id => known.get(id)!.bounds)
  return Object.freeze({
    ids,
    get(id: string) {
      if (!known.has(id)) throw new RangeError(`Unknown region ${id}`)
      return known.get(id)!.value
    },
    overlap: index.overlap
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
