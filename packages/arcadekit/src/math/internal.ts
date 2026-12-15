import { dual } from "effect/Function"

/** Match JSON checkpoints by canonicalizing negative zero. */
export function finite(value: number) {
  if (!Number.isFinite(value)) throw new RangeError("Expected a finite number")
  return value === 0 ? 0 : value
}

// Scale extreme values before squaring. Use the same order of operations in
// vector math and spatial traversal so that a distance is a valid query radius.
export function magnitude(x: number, y: number, z = 0, w = 0) {
  const squared = x * x + y * y + z * z + w * w
  if (squared >= 1e-300 && Number.isFinite(squared)) return Math.sqrt(squared)
  const scale = Math.max(Math.abs(x), Math.abs(y), Math.abs(z), Math.abs(w))
  if (!Number.isFinite(scale) || scale === 0) return scale
  x /= scale
  y /= scale
  z /= scale
  w /= scale
  return scale * Math.sqrt(x * x + y * y + z * z + w * w)
}

/** Normalize in scaled space even when the original length cannot be represented. */
export function unit(x: number, y: number, z = 0, w = 0) {
  const scale = finite(Math.max(Math.abs(x), Math.abs(y), Math.abs(z), Math.abs(w)))
  if (scale === 0) return undefined
  x /= scale
  y /= scale
  z /= scale
  w /= scale
  const n = Math.sqrt(x * x + y * y + z * z + w * w)
  return [x / n, y / n, z / n, w / n] as const
}

export function binary<A, B, C>(operation: (self: A, other: B) => C):
  ((self: A, other: B) => C) & ((other: B) => (self: A) => C) {
  return dual(2, operation)
}
