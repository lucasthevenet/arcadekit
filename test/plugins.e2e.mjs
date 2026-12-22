import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

browserTest("plugins", async open => {
  const page = await open(390)
  await page.waitForFunction(() => document.getElementById("state").textContent.includes("live"))
  assert.equal(await page.locator("#kite").count(), 1)

  await page.click("#save")
  await page.waitForFunction(() => document.querySelector("[role=status]").textContent === "Saved a flight")

  // The build without the kite cannot place the node the save has, so the session says which one it refused.
  await page.click("#wind")
  await page.waitForFunction(() => document.getElementById("state").textContent.startsWith("Weather ·"))
  assert.equal(await page.locator("#kite").count(), 0)
  await page.click("#load")
  await page.waitForFunction(() => document.getElementById("state").textContent.includes("rejected"))
  assert.match(await page.textContent("[role=status]"), /Festival\/Kite/)

  // The build it was saved from takes it back, and the kite is in the air again.
  await page.click("#wind")
  await page.click("#load")
  await page.waitForFunction(() => document.querySelector("[role=status]").textContent === "Restored a saved flight")
  await page.waitForFunction(() => document.getElementById("state").textContent.includes("live"))
  assert.equal(await page.locator("#kite").count(), 1)
})
