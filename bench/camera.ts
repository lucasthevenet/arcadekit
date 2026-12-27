import assert from "node:assert/strict"
import { setup, travel } from "../packages/arcadekit/test/fixtures/camera/camera.ts"
import { Vec2 } from "arcadekit/math"

let rover = setup(true, 1)[0]!
const start = performance.now()
let maxError = 0
for (let i = 0; i < 10_000; i++) {
  rover = travel({ ...rover, goal: Vec2.make(i % 1800, i % 900) })
  const { camera, at } = rover
  maxError = Math.max(maxError, Vec2.distance(camera.screenToWorld(camera.worldToScreen(at)), at))
}
assert.ok(maxError < 1e-8)
console.log({ updates: 10_000, ms: performance.now() - start, maxError })
