import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

browserTest("commands", async open => {
  const page = await open(395)
  const text = s => page.getByText(s, { exact: true })
  await text("Marsh").click()
  await page.getByRole("button", { name: "Ridge" }).click()
  await text("Clear skies · 19 °C").waitFor()
  // A controlled checkbox reflects the scene after the next committed tick.
  const feed = page.getByRole("checkbox", { name: "Radio feed" })
  assert.equal(await feed.isChecked(), true)
  await feed.click()
  await text("Radio off").waitFor()
  assert.equal(await feed.isChecked(), false)
  await page.waitForTimeout(900)
  assert.equal(await page.textContent("strong"), "Ridge")
  assert.equal(await page.textContent("output"), "Radio off")
  await feed.click()
  await page.waitForFunction(() => document.querySelector("output").value.includes("·"))
  assert.equal(await feed.isChecked(), true)
  await page.getByRole("button", { name: "Gorge" }).click()
  await text("Offline").waitFor()
})
