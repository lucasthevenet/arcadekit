import assert from "node:assert/strict"
import { browserTest, soon } from "./example-browser.mjs"

browserTest("sprites", async open => {
  const page = await open(370, true)
  const pixel = (x, y) => page.evaluate(([x, y]) =>
    [...document.querySelector("canvas").getContext("2d").getImageData(x, y, 1, 1).data], [x, y])
  await soon(async () => assert.deepEqual(await pixel(234, 30), [255, 218, 144, 255]))
  assert.notDeepEqual(await pixel(191, 30), [255, 218, 144, 255])
  assert.deepEqual(await pixel(51, 10), [255, 227, 170, 255])
  assert.deepEqual(await pixel(319, 65), [239, 129, 83, 255])
  await page.locator("canvas").tap()
  await soon(async () => assert.match(await page.textContent("output"), /High/))
  await page.keyboard.press("ArrowDown")
  await soon(async () => assert.match(await page.textContent("output"), /Low/))
  await page.click("#play")
  await page.waitForFunction(() => document.querySelector("output").value.includes("1 /"))
  await page.click("#play")
  await soon(async () => assert.equal(await page.textContent("#play"), "Resume"))
}, { keyboard: true })
