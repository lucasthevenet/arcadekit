import type { Ref } from "../ecs/Entity.js"

// The 2D implementation occupies the z=0 plane, so both dimensions share one traversal.
export type Point = readonly [number, number, number]
export interface Box {
  readonly min: Point
  readonly max: Point
}
export interface Leaf extends Box {
  readonly entity: Ref
}

/** A visit may tighten the distance bound for the remaining nodes. */
export type Search = (
  region: Box | undefined,
  distance: (box: Box) => number,
  limit: number,
  visit: (leaf: Leaf, distance: number) => number
) => void

export const compare = (a: Ref, b: Ref) => a.index - b.index || a.generation - b.generation

function cells(box: Box, size: number, limit: number, visit: (key: string) => void) {
  const [x, y, z] = box.min.map(v => Math.floor(v / size)) as [number, number, number]
  const [u, v, w] = box.max.map(v => Math.floor(v / size)) as [number, number, number]
  if (![x, y, z, u, v, w].every(Number.isSafeInteger) || (u - x + 1) * (v - y + 1) * (w - z + 1) > limit) {
    return false
  }
  for (let i = x; i <= u; i++) {
    for (let j = y; j <= v; j++) {
      for (let k = z; k <= w; k++) visit(`${i},${j},${k}`)
    }
  }
  return true
}

export function grid(leaves: readonly Leaf[], size: number): Search {
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("Expected a positive cell size")
  const buckets = new Map<string, Leaf[]>()
  const large: Leaf[] = []
  // A giant object never allocates an unbounded number of buckets.
  for (const leaf of leaves) {
    if (!cells(leaf, size, 256, key => {
      const bucket = buckets.get(key)
      if (bucket) bucket.push(leaf)
      else buckets.set(key, [leaf])
    })) large.push(leaf)
  }

  return (region, distance, limit, visit) => {
    function check(leaf: Leaf) {
      const d = distance(leaf)
      if (d <= limit && d !== Infinity) limit = visit(leaf, d)
    }
    if (region) {
      const seen = new Set<Leaf>()
      if (cells(region, size, Math.min(4096, leaves.length + 16), key => {
        const bucket = buckets.get(key)
        if (!bucket) return
        for (const leaf of bucket) {
          if (seen.has(leaf)) continue
          seen.add(leaf)
          check(leaf)
        }
      })) {
        for (const leaf of large) check(leaf)
        return
      }
    }
    for (const leaf of leaves) check(leaf)
  }
}

type Node = Leaf | (Box & { readonly left: Node; readonly right: Node })

/** Median splits keep recursion logarithmic, including when all boxes have the same center. */
function split(entries: Leaf[]): Node {
  if (entries.length === 1) return entries[0]!
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const box of entries) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, box.min[i]!)
      max[i] = Math.max(max[i]!, box.max[i]!)
    }
  }
  let axis = 0
  for (let i = 1; i < 3; i++) if (max[i]! - min[i]! > max[axis]! - min[axis]!) axis = i
  const center = (box: Box) => box.min[axis]! * 0.5 + box.max[axis]! * 0.5
  entries.sort((a, b) => center(a) - center(b) || compare(a.entity, b.entity))
  const middle = Math.floor(entries.length / 2)
  return { min, max, left: split(entries.slice(0, middle)), right: split(entries.slice(middle)) }
}

export function bvh(leaves: Leaf[]): Search {
  const root = leaves.length ? split(leaves) : undefined
  return (_, distance, limit, visit) => {
    function walk(node: Node, d: number) {
      if (d > limit || d === Infinity) return
      if ("entity" in node) {
        limit = visit(node, d)
        return
      }
      const left = distance(node.left)
      const right = distance(node.right)
      if (left <= right) {
        walk(node.left, left)
        walk(node.right, right)
      } else {
        walk(node.right, right)
        walk(node.left, left)
      }
    }
    if (root) walk(root, distance(root))
  }
}
