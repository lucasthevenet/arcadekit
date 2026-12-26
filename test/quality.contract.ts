import { Effect } from "effect"
import { Quality } from "arcadekit/quality"
import { Canvas } from "arcadekit/browser"
import { Display } from "./fixtures/quality/quality.ts"
declare const caps: Quality.Capabilities
const result = Quality.select(caps, [{ name: "basic", requires: ["canvas"] }])
const choice: "basic" = Effect.runSync(result).name
void choice
// @ts-expect-error unknown feature
Quality.select(caps, [{ name: "impossible", requires: ["unknown"] }])
// @ts-expect-error dynamic resolution is sampled synchronously
Canvas.configure({ resolution: async () => 1 })
// @ts-expect-error a view fills its element or has a size
Canvas.node(Display, { size: "full" }, () => null)
Canvas.node(Display, { size: "fill" }, h => h.circle("dot", { x: h.size[0] / 2, y: 0, radius: 1, fill: "red" }))
