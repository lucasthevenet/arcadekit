import * as Option from "effect/Option"
import * as Bounds2 from "../math/Bounds2.js"
import * as Mat3 from "../math/Mat3.js"
import * as Vec2 from "../math/Vec2.js"
import * as Scalar from "../math/Scalar.js"
import * as Viewport from "./Viewport.js"

export interface Options {
  readonly viewport: Viewport.Viewport
  readonly center: Vec2.Vec2
  readonly bounds?: Bounds2.Bounds2
  readonly rotation?: number
  /** Screen pixels per world unit. */
  readonly zoom?: number
}
export interface Camera extends Options {
  readonly rotation: number
  readonly zoom: number
  readonly offset: Vec2.Vec2
  readonly visible: Bounds2.Bounds2
  readonly matrix: Mat3.Mat3
  readonly inverse: Mat3.Mat3
  readonly worldToScreen: (p: Vec2.Vec2) => Vec2.Vec2
  readonly screenToWorld: (p: Vec2.Vec2) => Vec2.Vec2
}

function constrain(n: number, min: number, max: number, radius: number) {
  return max - min <= radius * 2 ? (min + max) / 2 : Scalar.clamp(n, min + radius, max - radius)
}
function build(options: Options, offset: Vec2.Vec2): Camera {
  const { viewport: v, zoom = 1, rotation = 0 } = options
  const viewport = Viewport.make(v.width, v.height, v.x, v.y)
  if (!Number.isFinite(zoom) || zoom <= 0) throw new RangeError("Expected a positive zoom")
  const bounds = options.bounds && Bounds2.make(options.bounds.min, options.bounds.max)
  let center = Vec2.make(options.center.x, options.center.y)
  if (bounds) {
    const c = Math.abs(Scalar.cos(rotation)), s = Math.abs(Scalar.sin(rotation))
    center = Vec2.make(
      constrain(center.x, bounds.min.x, bounds.max.x, (v.width * c + v.height * s) / (2 * zoom)),
      constrain(center.y, bounds.min.y, bounds.max.y, (v.width * s + v.height * c) / (2 * zoom)))
  }
  const origin = Vec2.add(Viewport.center(v), offset)
  const matrix = Mat3.multiply(Mat3.compose(origin, -rotation, Vec2.make(zoom, zoom)),
    Mat3.translation(Vec2.scale(center, -1)))
  const inverse = Option.getOrThrow(Mat3.inverse(matrix))
  const rect = Bounds2.make(Vec2.make(v.x, v.y), Vec2.make(v.x + v.width, v.y + v.height))
  return Object.freeze({
    viewport, center, zoom, rotation, offset, matrix, inverse, ...(bounds && { bounds }),
    visible: Bounds2.transform(rect, inverse),
    worldToScreen: (p: Vec2.Vec2) => Mat3.transformPoint(matrix, p),
    screenToWorld: (p: Vec2.Vec2) => Mat3.transformPoint(inverse, p)
  })
}

export const make = (options: Options): Camera => build(options, Vec2.zero)
export function minimap(bounds: Bounds2.Bounds2, viewport: Viewport.Viewport) {
  const size = Bounds2.size(bounds)
  const fitted = Viewport.fit(viewport, size.x, size.y)
  return make({ center: Bounds2.center(bounds), viewport: fitted, zoom: fitted.width / size.x })
}

/**
 * Move a camera towards a target. With a `speed` it slows down as it comes closer, and is in the same place after a
 * second however many calls that took. Without one it is there at once.
 */
export function follow(camera: Camera, target: Vec2.Vec2, options:
  | { readonly deadZone?: Vec2.Vec2; readonly speed?: never; readonly dt?: never }
  | {
    /** The full size, in world units, in which the target moves without the camera. */
    readonly deadZone?: Vec2.Vec2
    /** How fast the gap closes, per second. After `1 / speed` seconds about a third of it is left. */
    readonly speed: number
    /** Seconds since the last call. */
    readonly dt: number
  } = {}
) {
  const { deadZone = Vec2.zero, speed, dt } = options
  const valid = speed === undefined || speed >= 0 && dt >= 0 && Number.isFinite(speed * dt)
  if (!valid || deadZone.x < 0 || deadZone.y < 0) throw new RangeError("Invalid follow options")
  const part = speed === undefined ? 1 : 1 - Math.exp(-speed * dt)
  const delta = Vec2.rotate(Vec2.subtract(target, camera.center), -camera.rotation)
  const caps = Vec2.scale(deadZone, .5)
  const dx = delta.x - Scalar.clamp(delta.x, -caps.x, caps.x)
  const dy = delta.y - Scalar.clamp(delta.y, -caps.y, caps.y)
  const motion = Vec2.rotate(Vec2.make(dx * part, dy * part), camera.rotation)
  return make({ ...camera, center: Vec2.add(camera.center, motion) })
}

/** A decaying screen-space offset. Sampling shake never consumes simulation randomness. */
export function shake(camera: Camera, options: { amplitude: number; duration: number; elapsed: number; seed?: number }) {
  const { amplitude, duration, elapsed, seed = 0 } = options
  if (![amplitude, duration, elapsed, seed].every(Number.isFinite) || amplitude < 0 || duration <= 0 || elapsed < 0) {
    throw new RangeError("Invalid camera shake")
  }
  const amount = amplitude * (1 - Math.min(1, elapsed / duration)) ** 2
  return build(camera, Vec2.make(Scalar.sin(seed + 2.17 * elapsed) * amount, Scalar.cos(seed + 1.63 * elapsed) * amount))
}
