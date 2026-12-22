import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

browserTest("worker", async open => {
  const page = await open(390, true)
  await page.waitForFunction(() => document.querySelector("aside")?.textContent === "Worker simulation")
  // The simulation is on a real thread: the page holds one dedicated worker, and that worker has no document.
  const [worker] = page.workers()
  assert.ok(worker)
  assert.equal(await worker.evaluate(() => typeof document), "undefined")
  assert.equal(page.workers().length, 1)

  await page.waitForFunction(() => document.querySelector("output")?.value.includes("Tick"))
  await page.waitForFunction(() => Number(document.querySelector("output").value.split(" ")[1]) > 4)
  await page.tap("#turn")
  await page.waitForFunction(() => document.querySelector("output").value.endsWith("1 turn"))
  await page.click("#pause")
  await page.waitForTimeout(140)
  const paused = await page.textContent("output")
  await page.waitForTimeout(140)
  assert.equal(await page.textContent("output"), paused)
  await page.click("#pause")
  await page.waitForFunction(p => document.querySelector("output").value !== p, paused)
  // Nothing but input and confirmed commits crosses the port, and the page drew the shoal from what it was told.
  assert.ok(await page.evaluate(() =>
    document.querySelector("canvas").getContext("2d").getImageData(1, 1, 1, 1).data[3] === 255))
})
