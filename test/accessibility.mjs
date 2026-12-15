import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

await browserTest("accessibility", async open => {
  const page = await open(360, true)
  const buttons = page.locator("section button")
  assert.equal(await page.getAttribute("main", "data-reduced-motion"), "true")
  await page.uncheck("#sound")
  await buttons.first().focus()
  await page.keyboard.press("Enter")
  await page.waitForFunction(() => document.querySelector("#caption").textContent === "Low bell rings")
  await page.keyboard.press("End")
  await page.keyboard.press("Space")
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Enter")
  assert.equal(await page.textContent("output"), "Melody complete!")
  await page.click("#reset")
  await page.selectOption("select", "ar")
  assert.equal(await page.getAttribute("main", "dir"), "rtl")
  await page.check("#large")
  await page.check("#contrast")
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await buttons.first().focus()
  await page.keyboard.press("ArrowLeft")
  assert.ok(await buttons.nth(1).evaluate(b => b === document.activeElement))
  await page.evaluate(() => {
    document.querySelector("section button:nth-child(2)").disabled = true
    const pad = { buttons: Array.from({length: 16}, (_, i) => ({ pressed: i === 14 })) }
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] })
    document.querySelector("section button").focus()
  })
  await page.waitForFunction(() => document.querySelector("section button:last-child") === document.activeElement)
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.waitForFunction(() => !document.querySelector("main").hasAttribute("dir"))
  assert.equal(await page.locator("div[role=status]").count(), 0)
  await buttons.first().focus()
  await page.keyboard.press("End")
  assert.ok(await buttons.first().evaluate(b => b === document.activeElement))
})
