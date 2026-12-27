import { Bounds2, Scalar, Vec2 } from "arcadekit/math"

const size = Vec2.make(240, 120), half = Vec2.scale(size, 0.5)
export const start = half
export const zoom = 2

/** What `Draw2D.Camera` shows of a park of this size, for a picture in SVG that has no nodes. */
export function project({ x, y }: Vec2.Vec2, zoom: number) {
  const view = Vec2.scale(half, 1 / zoom)
  const center = Vec2.make(Scalar.clamp(x, view.x, size.x - view.x), Scalar.clamp(y, view.y, size.y - view.y))
  const visible = Bounds2.fromCenter(center, Vec2.scale(view, 2))
  return {
    center,
    frame: { x: visible.min.x, y: visible.min.y, width: 2 * view.x, height: 2 * view.y },
    transform: `translate(${half.x - center.x * zoom} ${half.y - center.y * zoom}) scale(${zoom})`
  }
}
