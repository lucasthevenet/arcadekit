import { strict as assert } from "node:assert"
import { Jump, end, flight } from "../examples/animation.ts"
import { browserTest, checkReplay } from "./example-browser.mjs"

await browserTest("animation", async open => {
  const page = await open(380, true)
  const batches = Array.from({ length: end }, (_, i) => i % flight === 26 ? [new Jump()] : [])
  await checkReplay(page, "animation", "Post", batches, 29)
  await page.tap("#go")
  await page.waitForSelector("#zone.ready")
  await page.keyboard.press("Space")
  await page.waitForFunction(() => document.getElementById("info").textContent.includes("1 / 5"))
  await page.waitForSelector("#zone.ready")
  await page.tap("#stage")
  await page.waitForFunction(() => document.getElementById("info").textContent.includes("2 / 5"))
  assert.ok(await page.locator(".pose").count() > 0)
})
console.log("Puffin Post matched across runtimes. Keyboard and touch deliveries passed.")
