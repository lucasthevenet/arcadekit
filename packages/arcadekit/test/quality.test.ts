import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Quality } from "arcadekit/quality"
import { Renderer } from "arcadekit/browser"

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
