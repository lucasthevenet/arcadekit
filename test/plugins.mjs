import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

await browserTest("plugins", async open => {
  const page = await open(390)
  await page.waitForFunction(() => document.querySelector("output").value.includes("Gentle"))
  const before = await page.textContent("output")
  await page.click("#save")
  const saved = await page.textContent("div")
  await page.click("#wind")
  await page.click("#load")
  assert.match(await page.textContent("div"), /configuration changed/)
  assert.notEqual(await page.textContent("output"), before)
  await page.click("#wind")
  await page.click("#load")
  assert.equal(await page.textContent("div"), saved.replace("Saved at", "Restored"))
})
