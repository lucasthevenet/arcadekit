import { strict as assert } from "node:assert"
import { browserTest } from "./example-browser.mjs"

browserTest("input", async open => {
  const page = await open(780, true)
  await page.keyboard.press("Space")
  await page.getByRole("button", { name: "Pause" }).click()
  await page.getByRole("button", { name: "Resume" }).waitFor()
  await page.getByRole("button", { name: "Swap keys" }).click()
  assert.equal(await page.locator("#left").textContent(), "← →")
  await page.keyboard.press("Space")
  await page.getByRole("button", { name: "Pause" }).waitFor()
  assert.equal(await page.locator("#right").textContent(), "A D")
  await page.setViewportSize({ width: 390, height: 730 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
})
