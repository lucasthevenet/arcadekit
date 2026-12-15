import { Viewport, Camera2D } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"

export const surface = Viewport.make(960, 480)
export const park = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
export const map = Camera2D.minimap(park, Viewport.make(220, 110, 370, 350))
export const colors = ["#ff6443", "#60cbff"] as const
export function setup(split: boolean, zoom: number) {
  return Viewport.split(surface, split ? 2 : 1, 1, 6).map((viewport, i) => ({
    camera: Camera2D.make({ viewport, bounds: park, zoom, center: Vec2.make(440 + 900 * i, 465) }),
    at: Vec2.make(440 + 900 * i, 465), goal: Vec2.make(440 + 900 * i, 465), heading: 0, color: colors[i]!
  }))
}
export type Rover = ReturnType<typeof setup>[number]
export function travel(r: Rover) {
  const distance = Vec2.distance(r.at, r.goal)
  if (distance > 0) {
    r.heading = Vec2.angle(Vec2.subtract(r.goal, r.at))
    r.at = Vec2.lerp(r.at, r.goal, Math.min(1, 7 / distance))
  }
  r.camera = Camera2D.follow(r.camera, r.at, { deadZone: Vec2.make(48, 48), response: .14 })
}
