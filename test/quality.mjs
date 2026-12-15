import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

await browserTest("quality", async open => {
  const page = await open(385)
  const wait = width => page.waitForFunction(w => document.querySelector("canvas").width === w, width)
  await wait(800)
  const original = await page.textContent("output")
  await page.click("button")
  await wait(400)
  assert.equal((await page.textContent("output")).split("·")[1], original.split("·")[1])
  const center = await page.evaluate(() => [...document.querySelector("canvas").getContext("2d").getImageData(200,100,1,1).data])
  assert.ok(center[0] > 100)
  await page.click("button")
  await wait(800)
  await page.selectOption("select", ".75")
  await wait(600)
  await page.locator("input").press("End")
  assert.match(await page.textContent("aside"), /Canvas/)
})
