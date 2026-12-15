import assert from "node:assert/strict"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Visibility } from "arcadekit/quality"

const f = Visibility.frustum(Camera3D.make({ eye: Vec3.unitZ, target: Vec3.zero, near: .1, far: 40,
  projection: { kind: "perspective", fov: 1 }, viewport: Viewport.make(800, 600) }))
const points = Array.from({ length: 1000 }, (_, i) => Vec3.make(i % 32 - 16, i % 29 - 14, 20 - i % 80))
const start = performance.now()
let visible = 0
for (let i = 0; i < 1000; i++) for (const p of points) if (f.sphere(p, .4)) visible++
assert.ok(visible > 0 && visible < 1000000)
console.log({ candidates: 1000000, visible, ms: performance.now() - start })
