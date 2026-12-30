// The 2D implementation occupies the z=0 plane, so both dimensions share one traversal.
export type Point = readonly [number, number, number]
export interface Box {
  readonly min: Point
  readonly max: Point
}
export interface Leaf extends Box {
  /** The place of its item in the list. */
  readonly at: number
}

/** A visit may tighten the distance bound for the remaining nodes. */
export type Search<out L extends Leaf = Leaf> = (
  region: Box | undefined,
  distance: (box: Box | L) => number,
  limit: number,
  visit: (leaf: L, distance: number) => number
) => void

/** So many cells to each side of the middle have a number for a key, which is found faster than a text. */
const side = 2 ** 16
const keyOf = (i: number, j: number, k: number) => Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) < side
  ? ((i + side) * 2 * side + j + side) * 2 * side + k + side : `${i},${j},${k}`

function cells(box: Box, size: number, limit: number, visit: (key: number | string) => void) {
  const [x, y, z] = box.min.map(v => Math.floor(v / size)) as [number, number, number]
  const [u, v, w] = box.max.map(v => Math.floor(v / size)) as [number, number, number]
  if (![x, y, z, u, v, w].every(Number.isSafeInteger) || (u - x + 1) * (v - y + 1) * (w - z + 1) > limit) {
    return false
  }
  for (let i = x; i <= u; i++) {
    for (let j = y; j <= v; j++) {
      for (let k = z; k <= w; k++) visit(keyOf(i, j, k))
    }
  }
  return true
}

/** The leaves in each cell of a grid, and those that are too large for one. */
function bucketed<L extends Leaf>(leaves: readonly L[], size: number) {
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("Expected a positive cell size")
  const buckets = new Map<number | string, L[]>()
  const large: L[] = []
  // A giant object never allocates an unbounded number of buckets.
  for (const leaf of leaves) {
    if (!cells(leaf, size, 256, key => {
      const bucket = buckets.get(key)
      if (bucket) bucket.push(leaf)
      else buckets.set(key, [leaf])
    })) large.push(leaf)
  }
  return { buckets, large }
}

/** Gives the leaves that can have a point of the plane in them, which are those in its cell. */
export function pointed<L extends Leaf>(leaves: readonly L[], size: number): (x: number, y: number) => readonly L[] {
  const { buckets, large } = bucketed(leaves, size), none: readonly L[] = []
  return (x, y) => {
    const here = buckets.get(keyOf(Math.floor(x / size), Math.floor(y / size), 0)) ?? none
    return large.length === 0 ? here : here.concat(large)
  }
}

export function grid(leaves: readonly Leaf[], size: number): Search {
  const { buckets, large } = bucketed(leaves, size)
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

type Node<L extends Leaf> = L | (Box & { readonly left: Node<L>; readonly right: Node<L> })

/** Median splits keep recursion logarithmic, including when all boxes have the same center. */
function split<L extends Leaf>(entries: L[]): Node<L> {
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
  entries.sort((a, b) => center(a) - center(b) || a.at - b.at)
  const middle = Math.floor(entries.length / 2)
  return { min, max, left: split(entries.slice(0, middle)), right: split(entries.slice(middle)) }
}

export function bvh<L extends Leaf>(leaves: L[]): Search<L> {
  const root = leaves.length ? split(leaves) : undefined
  return (_, distance, limit, visit) => {
    function walk(node: Node<L>, d: number) {
      if (d > limit || d === Infinity) return
      if ("at" in node) {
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
