import * as Option from "effect/Option"
import type { Ref } from "../ecs/Entity.js"
import { magnitude, unit } from "../math/internal.js"
import { compare, grid, bvh, type Box, type Leaf, type Point, type Search } from "./search.js"

export interface Entry<B> {
  readonly entity: Ref
  readonly bounds: B
}

export interface Hit<V> {
  readonly entity: Ref
  readonly point: V
  readonly distance: number
}

export interface Filter {
  readonly exclude?: Ref
}

export interface Index<V, B> {
  readonly size: number
  readonly overlap: (bounds: B, filter?: Filter) => readonly Ref[]
  readonly within: (point: V, radius: number, filter?: Filter) => readonly Hit<V>[]
  readonly nearest: (point: V, options?: Filter & { readonly maxDistance?: number }) => Option.Option<Hit<V>>
  readonly raycast: (origin: V, direction: V, maxDistance: number, filter?: Filter) => Option.Option<Hit<V>>
}

function range(distance: number) {
  if (!Number.isFinite(distance) || distance < 0) throw new RangeError("Expected a nonnegative finite distance")
  return distance
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const overlaps = (a: Box, b: Box) =>
  a.min[0] <= b.max[0] && b.min[0] <= a.max[0] &&
  a.min[1] <= b.max[1] && b.min[1] <= a.max[1] &&
  a.min[2] <= b.max[2] && b.min[2] <= a.max[2]

function distance(p: Point, { min, max }: Box) {
  return magnitude(
    Math.max(0, min[0] - p[0], p[0] - max[0]),
    Math.max(0, min[1] - p[1], p[1] - max[1]),
    Math.max(0, min[2] - p[2], p[2] - max[2])
  )
}

/** Intersect the ray with one slab per axis. Rays starting inside the box hit at distance zero. */
function cast(origin: Point, direction: Point, { min, max }: Box) {
  let near = 0, far = Infinity
  for (let i = 0; i < 3; i++) {
    const o = origin[i]!, d = direction[i]!
    if (d === 0) {
      if (o < min[i]! || o > max[i]!) return Infinity
    } else {
      const a = (min[i]! - o) / d, b = (max[i]! - o) / d
      near = Math.max(near, Math.min(a, b))
      far = Math.min(far, Math.max(a, b))
      if (near > far) return Infinity
    }
  }
  return near
}

export function indexes<V, B extends { readonly min: V; readonly max: V }>(
  dimensions: 2 | 3, coordinates: (v: V) => Point, vector: (x: number, y: number, z: number) => V
) {
  function point(v: V) {
    const p = coordinates(v)
    if (!p.every(Number.isFinite)) throw new RangeError("Expected finite coordinates")
    return p
  }

  function box(bounds: B): Box {
    const min = point(bounds.min), max = point(bounds.max)
    if (min.some((n, i) => n > max[i]!)) throw new RangeError("Inverted bounds")
    return { min, max }
  }

  function region([x, y, z]: Point, r: number): Box {
    const depth = dimensions === 3 ? r : 0
    return { min: [x - r, y - r, z - depth], max: [x + r, y + r, z + depth] }
  }

  function closest({ min, max }: Box, p: Point) {
    return vector(clamp(p[0], min[0], max[0]), clamp(p[1], min[1], max[1]), clamp(p[2], min[2], max[2]))
  }

  function build(entries: readonly Entry<B>[], construct: (leaves: Leaf[]) => Search): Index<V, B> {
    const ids = new Set<number>()
    const leaves = entries.map(({ entity: { index, generation }, bounds }) => {
      if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(generation) || generation < 1) {
        throw new TypeError("Invalid entity reference")
      }
      if (ids.has(index)) throw new TypeError(`Duplicate spatial entry for slot ${index}`)
      ids.add(index)
      return { entity: Object.freeze({ index, generation }), ...box(bounds) }
    })
    const search = construct(leaves)

    function first(
      area: Box | undefined, cost: (b: Box) => number, max: number, exclude: Ref | undefined,
      hitPoint: (leaf: Leaf, d: number) => V
    ): Option.Option<Hit<V>> {
      let best: Leaf | undefined
      let distance = max
      search(area, cost, max, (leaf, d) => {
        if (exclude && !compare(leaf.entity, exclude)) return distance
        if (!best || d < distance || compare(leaf.entity, best.entity) < 0) {
          best = leaf
          distance = d
        }
        return distance
      })
      return best ? Option.some(Object.freeze({ entity: best.entity, distance, point: hitPoint(best, distance) })) : Option.none()
    }

    const index: Index<V, B> = {
      size: leaves.length,
      overlap(bounds, { exclude } = {}) {
        const area = box(bounds)
        const hits: Ref[] = []
        search(area, b => overlaps(area, b) ? 0 : Infinity, 0, leaf => {
          if (!exclude || compare(leaf.entity, exclude)) hits.push(leaf.entity)
          return 0
        })
        return Object.freeze(hits.sort(compare))
      },
      within(center, radius, { exclude } = {}) {
        const p = point(center)
        const hits: Hit<V>[] = []
        search(region(p, range(radius)), b => distance(p, b), radius, (leaf, d) => {
          if (!exclude || compare(leaf.entity, exclude)) {
            hits.push(Object.freeze({ entity: leaf.entity, point: closest(leaf, p), distance: d }))
          }
          return radius
        })
        return Object.freeze(hits.sort((a, b) => a.distance - b.distance || compare(a.entity, b.entity)))
      },
      nearest(center, { maxDistance, exclude } = {}) {
        const p = point(center)
        const area = maxDistance === undefined ? undefined : region(p, range(maxDistance))
        return first(area, b => distance(p, b), maxDistance ?? Infinity, exclude, leaf => closest(leaf, p))
      },
      raycast(origin, direction, maxDistance, { exclude } = {}) {
        const o = point(origin), d = point(direction)
        const normalized = unit(...d)
        if (!normalized) throw new RangeError("Expected a nonzero ray direction")
        const dir: Point = [normalized[0], normalized[1], normalized[2]]
        return first(region(o, range(maxDistance)), b => cast(o, dir, b), maxDistance, exclude,
          (_, t) => vector(o[0] + t * dir[0], o[1] + t * dir[1], o[2] + t * dir[2]))
      }
    }
    return Object.freeze(index)
  }

  return {
    grid: (entries: readonly Entry<B>[], options: { readonly cellSize: number }) =>
      build(entries, leaves => grid(leaves, options.cellSize)),
    bvh: (entries: readonly Entry<B>[]) => build(entries, bvh)
  }
}
