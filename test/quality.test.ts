import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Bounds3, Vec3 } from "arcadekit/math"
import { Quality, Visibility } from "arcadekit/quality"
import { Renderer } from "arcadekit/browser"
import { survey, stars } from "./fixtures/quality/quality.ts"

it("a bounded controller resists spikes, holds near budget and recovers with headroom", () => {
  const q = Quality.adaptive({ scales: [.5, 1], budgetMs: 10, window: 30 })
  const sample = (ms: number, n = 30) => { for (let i = 0; i < n; i++) q.sample(ms) }
  sample(10000, 1); sample(10, 29)
  assert.equal(q.resolution(), 1)
  sample(12)
  assert.equal(q.resolution(), .5)
  sample(9)
  assert.equal(Renderer.pixelRatio({ pixelRatio: 2, resolution: q.resolution }), 1)
  assert.equal(Renderer.pixelRatio({ resolution: q.resolution }, 3), 1.5)
  assert.equal(Renderer.pixelRatio({ pixelRatio: 2, resolution: q.resolution }, 3), 1)
  sample(7)
  assert.equal(q.resolution(), 1)
  assert.throws(() => q.sample(NaN))
  assert.throws(() => Quality.adaptive({ scales: [1, 1] }))
  assert.throws(() => Renderer.pixelRatio({ resolution: () => 0 }))
})
it("a controller skips a cost of zero, which says that nothing was drawn", () => {
  const q = Quality.adaptive({ scales: [.5, 1], budgetMs: 10, window: 30 })
  // A view reads zero before the first draw of its surface, and again after the surface was opened anew.
  for (let i = 0; i < 29; i++) {
    q.sample(0)
    q.sample(12)
  }
  assert.equal(q.resolution(), 1)
  assert.equal(q.sample(12), true)
  assert.equal(q.resolution(), .5)
})
it.live("capability selection preserves preference order and reports no supported renderer", () => Effect.gen(function*() {
  const caps = { ...(yield* Quality.probe), webgl2: true }
  const chosen = Effect.runSync(Quality.select(caps, [
    { name: "GPU", requires: ["webgpu"] }, { name: "GL", requires: ["webgl2"] }
  ]))
  assert.equal(chosen.name, "GL")
  const failure = Effect.runSync(Effect.flip(Quality.select(caps, [{ name: "GPU", requires: ["webgpu"] }])))
  assert.deepEqual(failure.choices, ["GPU"])
}))
it("visible stars change as a logical camera pans", () => {
  assert.ok(survey(640).visible.length < stars.length / 5)
  assert.notDeepEqual(survey(640).visible, survey(1500).visible)
})
it("perspective and orthographic frusta reject objects past each plane, retaining intersections", () => {
  for (const projection of [{ kind: "orthographic", height: 2 }, { kind: "perspective", fov: Math.PI / 2 }] as const) {
    const c = Camera3D.make({ viewport: Viewport.make(100, 100), eye: Vec3.zero, target: Vec3.make(0, 0, -1),
      near: 1, far: 10, projection })
    const f = Visibility.frustum(c)
    for (const p of [Vec3.unitZ, Vec3.make(0, 0, -11), Vec3.make(5, 0, -2), Vec3.make(-5, 0, -2),
      Vec3.make(0, -5, -2), Vec3.make(0, 5, -2)]) {
      assert.equal(f.sphere(p, .2), false)
      assert.equal(f.box(Bounds3.fromCenter(p, Vec3.one)), false)
    }
    assert.ok(f.sphere(Vec3.zero, 1))
    assert.ok(f.box(Bounds3.make(Vec3.make(-1, -1, -2), Vec3.one)))
    for (let i = 0; i < 100; i++) {
      const p = c.screenToWorld({ x: i, y: 100 - i }, i / 100)
      assert.ok(f.sphere(p))
    }
  }
})
