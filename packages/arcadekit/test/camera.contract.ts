import type { Canvas } from "arcadekit/browser"
import { Camera2D, Camera3D, Viewport } from "arcadekit/camera"
import { Vec2, Vec3 } from "arcadekit/math"
const viewport = Viewport.make(100, 100)
const camera = Camera2D.make({ viewport, center: Vec2.zero })
const lens = Camera3D.make({
  viewport, eye: Vec3.unitZ, target: Vec3.zero, near: 1, far: 10,
  projection: { kind: "perspective", fov: 1 }
})
declare const draw: Canvas.Draw
draw.camera("view", camera, draw.rect("sky", { x: 0, y: 0, width: 100, height: 100, fill: "blue" }))
// @ts-expect-error Canvas requires an affine 2D view
draw.camera("bad", lens)
// @ts-expect-error 3D screen coordinates need a depth
lens.screenToWorld(Vec2.zero)
// @ts-expect-error immutable center
camera.center.x = 3
Camera2D.follow(camera, Vec2.zero, { deadZone: Vec2.one })
Camera2D.follow(camera, Vec2.zero, { speed: 5, dt: 1 / 60 })
// @ts-expect-error A speed needs the time that has passed.
Camera2D.follow(camera, Vec2.zero, { speed: 5 })
