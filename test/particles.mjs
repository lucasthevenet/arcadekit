import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

await browserTest("particles", async open => {
  const page = await open(380, true)
  assert.equal(await page.textContent("#pause"), "Resume")
  await page.click("#clear")
  await page.locator("canvas").tap()
  assert.equal(await page.textContent("output"), "250 sparks · 0 dropped")
  for (let i = 0; i < 5; i++) await page.click("#burst")
  assert.equal(await page.textContent("output"), "2400 sparks · 350 dropped")
  await page.click("#pause")
  await page.waitForFunction(() => parseInt(document.querySelector("output").value) < 2400)
})
