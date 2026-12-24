import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { Effect } from "effect"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Story } from "arcadekit/testing"
import { BellWalk, BellWalkLogic, Hike } from "./fixtures/constraints/constraints.ts"
import { browserTest } from "./example-browser.mjs"

browserTest("constraints", async open => {
  const result = await Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.simulate(BellWalkLogic, { roster: ["0"] })
    story.hold("0", Hike.Walk, 1)
    story.tick(135)
    assert.ok(story.model(BellWalk).rings > 0)
    const checkpoint = story.checkpoint()
    story.hold("0", Hike.Walk, -1)
    story.tick(90)
    return { checkpoint, end: story.checkpoint() }
  }).pipe(Effect.provide(Rapier2D.layer)))
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `import { Effect } from "effect"
        import { Rapier2D } from "@arcadekit/rapier/2d"
        import { Story } from "arcadekit/testing"
        import { BellWalkLogic, Hike } from "./test/fixtures/constraints/constraints.ts"
        export const resume = checkpoint => Effect.runPromise(Effect.gen(function*() {
          const story = yield* Story.simulate(BellWalkLogic, { roster: ["0"] })
          story.restore(checkpoint)
          story.hold("0", Hike.Walk, -1)
          story.tick(90)
          return story.checkpoint()
        }).pipe(Effect.provide(Rapier2D.layer)))`
    },
    bundle: true, globalName: "testBell", write: false
  })
  const page = await open(380, true)
  await page.waitForSelector("#hero[transform]", { state: "attached" })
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
}, { keyboard: true })
