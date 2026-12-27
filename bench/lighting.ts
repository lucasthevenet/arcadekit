import { RenderGraph, Three } from "@arcadekit/three"
import { bloom, outline } from "../packages/three/test/fixtures/lighting/lighting-three.ts"

const ink = outline({ ink: [0.05, 0.05, 0.2], threshold: 0.5 })
const start = performance.now()
for (let i = 0; i < 10_000; i++) {
  Three.configure({ graph: RenderGraph.panel().pipe(ink, bloom) })
}
console.log({ plans: 10_000, compileMs: performance.now() - start })
