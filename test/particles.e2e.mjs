import assert from "node:assert/strict"
import { browserTest, soon } from "./example-browser.mjs"

browserTest("particles", async open => {
  const page = await open(380, true)
  const reads = text => soon(async () => assert.equal(await page.textContent("output"), text))
  await soon(async () => assert.equal(await page.textContent("#pause"), "Resume"))
  await page.click("#clear")
  await reads("0 sparks · 0 dropped")
  await page.locator("canvas").tap()
  await reads("250 sparks · 0 dropped")
  for (let i = 0; i < 5; i++) await page.click("#burst")
  await reads("2400 sparks · 350 dropped")
  await page.click("#pause")
  await page.waitForFunction(() => parseInt(document.querySelector("output").value) < 2400)
}, { keyboard: true })
