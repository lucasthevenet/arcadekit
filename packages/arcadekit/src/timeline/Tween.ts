import * as Scalar from "../math/Scalar.js"

export const curves = Object.freeze({
  linear: (t: number) => t,
  inQuad: (t: number) => t * t,
  outQuad: (t: number) => t * (2 - t),
  inOutQuad: (t: number) => t < .5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2,
  inCubic: (t: number) => t ** 3,
  outCubic: (t: number) => 1 - (1 - t) ** 3,
  inOutCubic: (t: number) => t < .5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3,
  smooth: (t: number) => t * t * (3 - 2 * t),
  hold: (t: number) => t < 1 ? 0 : 1
})
export type Ease = keyof typeof curves | readonly [x1: number, y1: number, x2: number, y2: number]
export interface To<K extends string> {
  readonly _tag: "To"
  readonly channel: K
  readonly value: number
  readonly ticks: number
  readonly ease: Ease
}

export function duration(ticks: number) {
  if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive whole duration")
  return ticks
}
function bezier(a: number, b: number, t: number) {
  const u = 1 - t
  return 3 * u * t * (u * a + t * b) + t ** 3
}

export function curve(ease: Ease): (t: number) => number {
  if (typeof ease === "string") {
    if (!Object.hasOwn(curves, ease)) throw new TypeError("Unknown easing curve")
    return curves[ease]
  }
  const [x1, y1, x2, y2] = ease
  if (ease.length !== 4 || !ease.every(Number.isFinite) || x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
    throw new RangeError("Expected a cubic Bézier with x coordinates in [0, 1]")
  }
  return t => {
    if (t === 0 || t === 1) return t
    // Invert the time coordinate, even for curves with a horizontal tangent.
    let lo = 0, hi = 1
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) * .5
      if (bezier(x1, x2, mid) < t) lo = mid
      else hi = mid
    }
    return bezier(y1, y2, (lo + hi) * .5)
  }
}

export function sample(from: number, to: number, progress: number, ease: Ease = "linear") {
  if (!Number.isFinite(progress)) throw new RangeError("Expected finite progress")
  return Scalar.lerp(from, to, curve(ease)(Math.max(0, Math.min(progress, 1))))
}

export function to<const K extends string>(channel: K, value: number, ticks: number, ease: Ease = "linear"): To<K> {
  if (!channel.trim() || !Number.isFinite(value)) throw new TypeError("Invalid tween target")
  curve(ease)
  return Object.freeze({
    _tag: "To", channel, value, ticks: duration(ticks),
    ease: typeof ease === "string" ? ease : Object.freeze([...ease] as const)
  })
}
