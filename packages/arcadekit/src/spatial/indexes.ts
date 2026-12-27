import * as Option from "effect/Option"
import { magnitude, unit } from "../math/internal.js"
import { grid, bvh, type Box, type Leaf, type Point, type Search } from "./search.js"

export interface Hit<out A, out V> {
  readonly item: A
  /** The nearest point of its box, or where a ray meets it. */
  readonly point: V
  readonly distance: number
}

export interface Filter<in A> {
  /** Only items that pass are found. */
  readonly where?: (item: A) => boolean
}

/** A snapshot of the boxes of a list. It does not follow what moves, so build it again when something did. */
export interface Index<in out A, in out V, in B> {
  readonly size: number
  /** Everything that touches a box, in the order of the list. */
  readonly overlap: (bounds: B, filter?: Filter<A>) => readonly A[]
  /** Nearest first. Of two at one distance, the earlier one of the list. */
  readonly within: (point: V, radius: number, filter?: Filter<A>) => readonly Hit<A, V>[]
  readonly nearest: (point: V, options?: Filter<A> & { readonly maxDistance?: number }) => Option.Option<Hit<A, V>>
  readonly raycast: (origin: V, direction: V, maxDistance: number, filter?: Filter<A>) => Option.Option<Hit<A, V>>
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

  function build<A>(list: readonly A[], bounds: (item: A) => B, construct: (leaves: Leaf[]) => Search): Index<A, V, B> {
    const items = [...list]
    const search = construct(items.map((item, at) => ({ at, ...box(bounds(item)) })))

    function first(
      area: Box | undefined, cost: (b: Box) => number, max: number, where: Filter<A>["where"],
      hitPoint: (leaf: Leaf, d: number) => V
    ): Option.Option<Hit<A, V>> {
      let best: Leaf | undefined
      let distance = max
      search(area, cost, max, (leaf, d) => {
        if (where && !where(items[leaf.at]!)) return distance
        if (!best || d < distance || leaf.at < best.at) {
          best = leaf
          distance = d
        }
        return distance
      })
      return best ? Option.some(Object.freeze({ item: items[best.at]!, distance, point: hitPoint(best, distance) })) : Option.none()
    }

    const index: Index<A, V, B> = {
      size: items.length,
      overlap(bounds, { where } = {}) {
        const area = box(bounds)
        const hits: number[] = []
        search(area, b => overlaps(area, b) ? 0 : Infinity, 0, ({ at }) => {
          if (!where || where(items[at]!)) hits.push(at)
          return 0
        })
        return Object.freeze(hits.sort((a, b) => a - b).map(at => items[at]!))
      },
      within(center, radius, { where } = {}) {
        const p = point(center)
        const hits: { readonly leaf: Leaf; readonly d: number }[] = []
        search(region(p, range(radius)), b => distance(p, b), radius, (leaf, d) => {
          if (!where || where(items[leaf.at]!)) hits.push({ leaf, d })
          return radius
        })
        return Object.freeze(hits.sort((a, b) => a.d - b.d || a.leaf.at - b.leaf.at).map(({ leaf, d }) =>
          Object.freeze({ item: items[leaf.at]!, point: closest(leaf, p), distance: d })))
      },
      nearest(center, { maxDistance, where } = {}) {
        const p = point(center)
        const area = maxDistance === undefined ? undefined : region(p, range(maxDistance))
        return first(area, b => distance(p, b), maxDistance ?? Infinity, where, leaf => closest(leaf, p))
      },
      raycast(origin, direction, maxDistance, { where } = {}) {
        const o = point(origin), d = point(direction)
        const normalized = unit(...d)
        if (!normalized) throw new RangeError("Expected a nonzero ray direction")
        const dir: Point = [normalized[0], normalized[1], normalized[2]]
        return first(region(o, range(maxDistance)), b => cast(o, dir, b), maxDistance, where,
          (_, t) => vector(o[0] + t * dir[0], o[1] + t * dir[1], o[2] + t * dir[2]))
      }
    }
    return Object.freeze(index)
  }

  return {
    grid: <A>(items: readonly A[], bounds: (item: A) => B, options: { readonly cellSize: number }) =>
      build(items, bounds, leaves => grid(leaves, options.cellSize)),
    bvh: <A>(items: readonly A[], bounds: (item: A) => B) => build(items, bounds, bvh)
  }
}
