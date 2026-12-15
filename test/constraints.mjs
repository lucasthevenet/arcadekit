import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { Effect } from "effect"
import { Rapier2D } from "arcadekit/physics2d"
import { bellWalk } from "../examples/constraints.ts"
import { browserTest } from "./example-browser.mjs"

const result = await Effect.runPromise(Effect.gen(function*() {
  const scene = yield* bellWalk
  let s = scene.initial({})
  for (let i = 0; i < 135; i++) s = scene.step(s, { input: { walk: 1 } }).state
  assert.ok(s.model > 0)
  const checkpoint = scene.checkpoint(s)
  for (let i = 0; i < 90; i++) s = scene.step(s, { input: { walk: -1 } }).state
  return { checkpoint, end: scene.checkpoint(s) }
}).pipe(Effect.provide(Rapier2D.layer({ events: true, substeps: 2 }))))
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `import { Effect } from "effect"
      import { Rapier2D } from "arcadekit/physics2d"
      import { bellWalk } from "./examples/constraints.ts"
      export const resume = checkpoint => Effect.runPromise(Effect.gen(function*() {
        const scene = yield* bellWalk
        let s = yield* scene.restore(checkpoint)
        for (let i = 0; i < 90; i++) s = scene.step(s, { input: { walk: -1 } }).state
        return scene.checkpoint(s)
      }).pipe(Effect.provide(Rapier2D.layer({ events: true, substeps: 2 }))))`
  },
  bundle: true, globalName: "testBell", write: false
})
await browserTest("constraints", async open => {
  const page = await open(380, true)
  await page.waitForFunction(() => document.getElementById("hero").hasAttribute("transform"))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.equal(await page.evaluate(json => testBell.resume(json), result.checkpoint), result.end)
  await page.keyboard.down("ArrowRight")
  await page.waitForFunction(() => document.getElementById("rings").textContent === "1")
  await page.keyboard.up("ArrowRight")
  await page.tap("#reset")
  await page.waitForFunction(() => document.getElementById("rings").textContent === "0")
  await page.locator("#right").hover()
  await page.mouse.down()
  await page.waitForFunction(() => document.getElementById("rings").textContent === "1")
  await page.mouse.up()
})
console.log("Bell Walk matched 90 ticks from a mid-swing Node checkpoint in Chromium. Keyboard, pointer and restart passed.")
