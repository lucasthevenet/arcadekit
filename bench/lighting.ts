import assert from "node:assert/strict"
import { RenderGraph } from "@arcadekit/three"
import { glow } from "../examples/lighting-three.ts"
const start = performance.now()
for (let i = 0; i < 10000; i++) {
  const plan = RenderGraph.define(glow.passes, glow.output)
  assert.equal(plan.order.length, 3)
}
console.log({ plans: 10_000, compileMs: performance.now() - start })
