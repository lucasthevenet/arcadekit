export interface Point {
  readonly x: number
  readonly y: number
  readonly z?: number
}

export interface Radius {
  readonly enter: number
  /** A larger exit radius reduces churn at a view boundary. */
  readonly exit?: number
}

/** Build a per-viewer 2D circle or 3D sphere. Use the same units as the scene. */
export function radius(origin: Point, options: number | Radius) {
  const enter = typeof options === "number" ? options : options.enter
  const exit = typeof options === "number" ? options : options.exit ?? enter
  if (![origin.x, origin.y, origin.z ?? 0].every(Number.isFinite)) throw new RangeError("Invalid interest origin")
  if (!Number.isFinite(enter) || !Number.isFinite(exit) || enter < 0 || exit < enter) {
    throw new RangeError("Expected finite 0 <= enter <= exit")
  }
  const { x, y, z } = origin
  return (point: Point, known = false) => {
    if ((point.z === undefined) !== (z === undefined)) return false
    const dx = point.x - x, dy = point.y - y, dz = (point.z ?? 0) - (z ?? 0)
    const limit = known ? exit : enter
    return dx * dx + dy * dy + dz * dz <= limit * limit
  }
}

/** A closed rectangle or box, e.g. an authoritative camera viewport. */
export function box(min: Point, max: Point) {
  const lo = { ...min }, hi = { ...max }
  if (![lo.x, lo.y, hi.x, hi.y, lo.z ?? 0, hi.z ?? 0].every(Number.isFinite) ||
    lo.x > hi.x || lo.y > hi.y || (lo.z === undefined) !== (hi.z === undefined) || (lo.z ?? 0) > (hi.z ?? 0)) {
    throw new RangeError("Invalid interest bounds")
  }
  return (p: Point) => p.x >= lo.x && p.x <= hi.x && p.y >= lo.y && p.y <= hi.y &&
    (lo.z === undefined ? p.z === undefined : p.z !== undefined && p.z >= lo.z && p.z <= hi.z!)
}

/** Match any of the viewer's subscribed regions. */
export function regions<K extends string | number>(ids: Iterable<K>) {
  const set = new Set(ids)
  return (id: K) => set.has(id)
}
