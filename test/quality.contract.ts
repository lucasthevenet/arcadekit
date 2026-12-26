import { Effect } from "effect"
import { Quality } from "arcadekit/quality"
import { Browser, Canvas } from "arcadekit/browser"
import { Display } from "./fixtures/quality/quality.ts"
declare const caps: Quality.Capabilities
const result = Quality.select(caps, [{ name: "basic", requires: ["canvas"] }])
const choice: "basic" = Effect.runSync(result).name
void choice
// @ts-expect-error unknown feature
Quality.select(caps, [{ name: "impossible", requires: ["unknown"] }])
// @ts-expect-error dynamic resolution is sampled synchronously
Canvas.configure({ resolution: async () => 1 })
// @ts-expect-error a surface fills its element or has a size
Browser.surface(Display, { size: "full" })
Browser.surface(Display, { size: "fill" })
