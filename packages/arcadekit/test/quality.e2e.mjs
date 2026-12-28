import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

browserTest("quality", async open => {
  const page = await open(385)
  const wait = width => page.waitForFunction(w => document.querySelector("canvas").width === w, width)
  // Two viewports of one display, each with the size its view asked for. Both are read at one moment, because a slow
  // machine takes the resolution of the first one down as soon as it has drawn a few frames.
  await page.waitForFunction(() => Array.from(document.querySelectorAll("canvas"), c => c.width).join() === "800,900")
  const overview = await page.locator("canvas").nth(1).elementHandle()
  // The window the overview draws around the visible region, polled because a paint follows the tick.
  const marker = (x, lit) =>
    page.waitForFunction(([x, lit]) => {
      const canvas = document.querySelectorAll("canvas")[1]
      const green = canvas.getContext("2d").getImageData(x, 32, 1, 1).data[1]
      return lit ? green > 220 : green < 220
    }, [x, lit])
  await marker(62, true)

  // Drawing all 2400 stars costs more than the budget, so the adaptive resolution drops a step. Most machines are done
  // within the budget, so a frame with that many circles waits here for as long as a slow one takes.
  await page.evaluate(() => {
    const { arc } = CanvasRenderingContext2D.prototype
    let frame, circles = 0
    CanvasRenderingContext2D.prototype.arc = function(...args) {
      if (frame !== document.timeline.currentTime) [frame, circles] = [document.timeline.currentTime, 0]
      if (++circles === 2000) for (const end = performance.now() + 16; performance.now() < end;);
      return arc.apply(this, args)
    }
  })
  await page.click("button")
  await page.waitForFunction(() => document.querySelector("output").textContent.includes("2400/2400 stars"))
  await page.waitForFunction(() => document.querySelector("canvas").width < 800)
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
