import { strict as assert } from "node:assert"
import { Paint, rounds, period } from "../examples/timers.ts"
import { browserTest, checkReplay } from "./example-browser.mjs"

await browserTest("timers", async open => {
  const page = await open(390, true)
  const batches = Array.from({ length: rounds * period }, (_, i) => i % 8 ? [] : [new Paint()])
  await checkReplay(page, "timers", "Starfall", batches, 75)
  await page.tap("#go")
  await page.tap(".lit")
  await page.waitForFunction(() => document.getElementById("score").textContent === "1")
  await page.tap("#sky")
  await page.waitForFunction(() => document.body.dataset.sky !== "0")
  await page.keyboard.press("Escape")
  assert.equal(await page.innerText("#title"), "Paused")
  await page.tap("#go")
  await page.waitForSelector(".lit")
  const key = await page.innerText(".lit kbd")
  await page.keyboard.press(key.toLowerCase())
  await page.waitForFunction(() => document.getElementById("score").textContent === "2")
})
console.log("Starfall passed keyboard, touch, pause, sky changes and 432 ticks of cross-runtime replay.")
