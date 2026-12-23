import { strict as assert } from "node:assert"
import { clock, end, flight, PostLogic, Wings } from "../examples/animation/animation.ts"
import { browserTest, checkSessionReplay, played } from "./example-browser.mjs"

browserTest("animation", async open => {
  const page = await open(380, true)
  const batches = Array.from({ length: end }, (_, i) => i % flight === 26 ? [Wings.Flap] : [])
  await checkSessionReplay(page, "animation", "PostLogic", played(PostLogic, batches, { dt: clock.dt }), 29)
  await page.tap("#go")
  // A flap is only right while the letter is in the zone, and a busy machine can deliver the press after it has left.
  // Such a press scores nothing, by the rules, so the next letter gets another one.
  const score = () => page.locator("#info").textContent()
  const deliver = async (flap, text) => {
    for (let tries = 0; tries < 4 && !(await score()).includes(text); tries++) {
      await page.waitForSelector("#zone.ready")
      await flap()
      await page.waitForSelector("#zone:not(.ready)")
      // A flap late in the zone delivers just after the letter has left it.
      await page.waitForFunction(text => document.getElementById("info").textContent.includes(text), text, { timeout: 500 })
        .catch(() => {})
    }
    assert.ok((await score()).includes(text), await score())
  }
  await deliver(() => page.keyboard.press("Space"), "1 / 5")
  // The finger is aimed beforehand: `page.tap` waits for the stage to settle first, which can outlast the zone.
  const { x, y, width, height } = await page.locator("#stage").boundingBox()
  await deliver(() => page.touchscreen.tap(x + width / 2, y + height / 2), "2 / 5")
  assert.ok(await page.locator(".pose").count() > 0)
}, { keyboard: true })
