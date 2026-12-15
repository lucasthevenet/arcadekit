import { strict as assert } from "node:assert"
import { browserTest } from "./example-browser.mjs"

await browserTest("camera", async open => {
  for (const width of [1000, 385]) {
    const page = await open(width, true)
    const box = await page.locator("canvas").boundingBox()
    const tap = (x, y) => page.touchscreen.tap(box.x + x / 960 * box.width, box.y + y / 480 * box.height)
    await tap(750, 160)
    await page.waitForFunction(() => document.querySelector("output").value.startsWith("Blue"))
    await tap(480, 405)
    await page.waitForFunction(() => /^Blue · 9[4567]\d, 4[6789]\d/.test(document.querySelector("output").value))
    await page.click("#mode")
    await page.waitForFunction(() => document.querySelector("output").value.startsWith("Red"))
    assert.equal(await page.textContent("#mode"), "Split view")
    await page.locator("input").press("End")
    await page.click("#shake")
    await tap(590, 240)
    await page.waitForFunction(() => /^Red · 49\d,/.test(document.querySelector("output").value))
  }
})
