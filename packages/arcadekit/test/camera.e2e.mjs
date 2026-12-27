import { strict as assert } from "node:assert"
import { browserTest } from "./example-browser.mjs"

browserTest("camera", async open => {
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
    // A rover may be 24 away from the middle before the camera goes along, and the shake moves the tap by up to 7. With a
    // zoom of 1 the rover would stop at 590 or more.
    await page.waitForFunction(() => /^Red · (4[89]|5[0-4])\d,/.test(document.querySelector("output").value))
  }
}, { keyboard: true })
