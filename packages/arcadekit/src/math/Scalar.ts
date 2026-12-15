import { finite } from "./internal.js"

export { sin, cos, atan2 } from "./angles.js"

export const radians = (degrees: number) => finite(degrees * (Math.PI / 180))
export const degrees = (radians: number) => finite(radians * (180 / Math.PI))

export function clamp(value: number, min: number, max: number) {
  if (finite(min) > finite(max)) throw new RangeError("Inverted range")
  return Math.min(max, Math.max(min, finite(value)))
}

/** Wrap into [min, max), including negative inputs. */
export function wrap(value: number, min: number, max: number) {
  const span = finite(max - min)
  if (span <= 0) throw new RangeError("Expected a positive interval")
  if (value >= min && value < max) return finite(value)
  const offset = finite(value - min) % span
  const result = offset < 0 ? max + offset : min + offset
  return finite(result >= max ? min : result)
}

export function lerp(start: number, end: number, t: number) {
  // Preserve a fixed coordinate exactly when following an axis-aligned edge.
  if (start === end) {
    finite(t)
    return finite(start)
  }
  return finite(start * (1 - t) + end * t)
}
export const angleDelta = (start: number, end: number) => wrap(end - start, -Math.PI, Math.PI)
export const lerpAngle = (start: number, end: number, t: number) => finite(start + angleDelta(start, end) * t)

export function smoothstep(start: number, end: number, value: number) {
  if (finite(end) <= finite(start)) throw new RangeError("Expected increasing edges")
  const t = clamp((value - start) / (end - start), 0, 1)
  return t * t * (3 - 2 * t)
}
