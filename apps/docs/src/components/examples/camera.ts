import { Camera2D, Viewport } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"

const viewport = Viewport.make(240, 120)
const bounds = Bounds2.make(Vec2.zero, Vec2.make(viewport.width, viewport.height))
export const start = Viewport.center(viewport)
export const zoom = 2

export function project(center: Vec2.Vec2, zoom: number) {
  const camera = Camera2D.make({ viewport, center, bounds, zoom })
  const { min } = camera.visible
  const size = Bounds2.size(camera.visible)
  const origin = camera.worldToScreen(Vec2.zero)
  return {
    center: camera.center,
    frame: { x: min.x, y: min.y, width: size.x, height: size.y },
    transform: `translate(${origin.x} ${origin.y}) scale(${camera.zoom})`
  }
}
