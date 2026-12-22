import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

browserTest("quality", async open => {
  const page = await open(385)
  const wait = width => page.waitForFunction(w => document.querySelector("canvas").width === w, width)
  await wait(800)
  const overview = await page.locator("canvas").nth(1).elementHandle()
  // Two viewports of one display, each with the size its panel asked for.
  assert.deepEqual(await page.locator("canvas").evaluateAll(cs => cs.map(c => c.width)), [800, 900])
  // The window the overview draws around the visible region, polled because a paint follows the commit.
  const marker = (x, lit) =>
    page.waitForFunction(([x, lit]) => {
      const canvas = document.querySelectorAll("canvas")[1]
      const green = canvas.getContext("2d").getImageData(x, 32, 1, 1).data[1]
      return lit ? green > 220 : green < 220
    }, [x, lit])
  await marker(62, true)

  // Drawing all 2400 stars costs more than the budget, so the adaptive resolution drops a step.
  await page.click("button")
  await page.waitForFunction(() => document.querySelector("canvas").width < 800)
  assert.match(await page.textContent("output"), /2400\/2400 stars/)
  // The planet the camera is centred on is still drawn, whatever resolution the sky settled at.
  const center = await page.evaluate(() => {
    const canvas = document.querySelector("canvas")
    const data = canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data
    return [...data]
  })
  assert.ok(center[0] > 100)

  // Culling the offscreen stars brings the resolution back, and a chosen one holds whatever a draw costs.
  await page.click("button")
  await wait(800)
  await page.selectOption("select", ".75")
  await wait(600)
  await page.waitForFunction(() => document.querySelector("output").textContent.startsWith("600 × 300"))
  assert.equal(await page.inputValue("select"), ".75")

  // Panning moves the window of the overview, which keeps its own resolution.
  await page.locator("input").press("End")
  await page.waitForFunction(() => document.querySelector("input").value === "3200")
  assert.equal(await overview.evaluate(c => c.isConnected && c.width), 900)
  await marker(62, false)
  await marker(702, true)
  assert.match(await page.textContent("aside"), /Canvas/)
})
