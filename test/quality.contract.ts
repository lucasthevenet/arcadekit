import { Effect } from "effect"
import { Quality } from "arcadekit/quality"
import { Canvas } from "arcadekit/browser"
declare const caps: Quality.Capabilities
const result = Quality.select(caps, [{ name: "basic", requires: ["canvas"] }])
const choice: "basic" = Effect.runSync(result).name
void choice
// @ts-expect-error unknown feature
Quality.select(caps, [{ name: "impossible", requires: ["unknown"] }])
// @ts-expect-error dynamic resolution is sampled synchronously
Canvas.configure({ resolution: async () => 1 })
