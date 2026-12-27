/** What it costs to leave out what a camera in space does not see. */
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import { Input, Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { Draw3D, Three } from "@arcadekit/three"

let camera: typeof Draw3D.Camera.Service | undefined
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 1 })
    camera = yield* Draw3D.Camera.add("Camera", { fov: 57, far: 40 })
  })
}) {}
const View = Browser.surface(Page, { size: [800, 600] })
await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(View)
  story.paint(View)
  const seen = yield* camera!.frustum
  const points = Array.from({ length: 1000 }, (_, i) => Vec3.make(i % 32 - 16, i % 29 - 14, 20 - i % 80))
  const start = performance.now()
  let visible = 0
  for (let i = 0; i < 1000; i++) for (const p of points) if (seen.sphere(p, .4)) visible++
  assert.ok(visible > 0 && visible < 1000000)
  console.log({ candidates: 1000000, visible, ms: performance.now() - start })
})).pipe(Effect.provide([Three.layer, Input.layer()])) as Effect.Effect<void>)
