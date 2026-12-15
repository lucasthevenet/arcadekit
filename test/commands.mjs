import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

await browserTest("commands", async open => {
  const page = await open(395)
  const text = s => page.getByText(s, { exact: true })
  await text("Marsh").click()
  await page.getByRole("button", { name: "Ridge" }).click()
  await text("Clear skies · 19 °C").waitFor()
  await page.locator("input").uncheck()
  await page.waitForTimeout(900)
  assert.equal(await page.textContent("strong"), "Ridge")
  assert.equal(await page.textContent("output"), "Radio off")
  await page.locator("input").check()
  await page.waitForFunction(() => document.querySelector("output").value.includes("·"))
  await page.getByRole("button", { name: "Gorge" }).click()
  await text("Offline").waitFor()
})
