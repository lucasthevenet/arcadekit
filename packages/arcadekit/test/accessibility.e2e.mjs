import assert from "node:assert/strict"
import { browserTest, soon } from "./example-browser.mjs"

browserTest("accessibility", async open => {
  const page = await open(360, true)
  const buttons = page.locator("section button")
  await soon(async () => assert.equal(await page.getAttribute("main", "data-reduced-motion"), "true"))
  await buttons.first().waitFor()
  assert.ok(await page.evaluate(() => document.activeElement === document.body), "The page leaves the focus alone")
  // The page takes a change on its next tick, and until then the box shows what the page holds.
  const choose = async (box, on) => {
    await page.click(box)
    await soon(async () => assert.equal(await page.isChecked(box), on))
  }
  await choose("#sound", false)
  await buttons.first().focus()
  await page.keyboard.press("Enter")
  await page.waitForFunction(() => document.querySelector("#caption").textContent === "Low bell rings")
  // Round from the first one to the last.
  await page.keyboard.press("ArrowLeft")
  await soon(async () => assert.ok(await buttons.last().evaluate(b => b === document.activeElement)))
  await page.keyboard.press("Space")
  await soon(async () => assert.equal(await page.textContent("#caption"), "High bell rings"))
  await page.keyboard.press("ArrowLeft")
  await soon(async () => assert.ok(await buttons.nth(1).evaluate(b => b === document.activeElement)))
  await page.keyboard.press("Enter")
  await soon(async () => assert.equal(await page.textContent("output"), "Melody complete!"))
  await page.click("#reset")
  await page.selectOption("select", "ar")
  await soon(async () => assert.equal(await page.getAttribute("main", "dir"), "rtl"))
  await choose("#large", true)
  await choose("#contrast", true)
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await buttons.first().focus()
  await page.keyboard.press("ArrowLeft")
  await soon(async () => assert.ok(await buttons.nth(1).evaluate(b => b === document.activeElement)))
  await page.evaluate(() => {
    const pad = { buttons: Array.from({length: 16}, (_, i) => ({ pressed: i === 14 })) }
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] })
  })
  await page.waitForFunction(() => document.querySelector("section button:last-child") === document.activeElement)
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.waitForFunction(() => !document.querySelector("main").hasAttribute("dir"))
  assert.equal(await page.locator("div[role=status]").count(), 0)
  assert.equal(await buttons.count(), 0, "The host takes down what it mounted")
}, { keyboard: true })
