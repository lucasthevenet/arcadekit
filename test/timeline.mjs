import { strict as assert } from "node:assert"
import { browserTest } from "./example-browser.mjs"
import { Crossing } from "../examples/timeline.ts"

await browserTest("timeline", async open => {
  const page = await open(360, true)
  const position = () => page.locator("#seek").inputValue()
  await page.tap("#toggle")
  await page.waitForFunction(() => document.querySelector("#toggle").textContent === "Resume")
  const paused = await position()
  await page.waitForFunction(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))
  assert.equal(await position(), paused)
  await page.locator("#seek").fill("166")
  assert.equal(await page.innerText("#cue"), "Preview")
  await page.tap("#toggle")
  await page.waitForFunction(() => document.getElementById("cue").textContent === "Lanterns on")
  await page.tap("#skip")
  await page.waitForFunction(() => document.querySelector("#skip").disabled)
  assert.equal(await position(), String(Crossing.duration))
  assert.equal(await page.innerText("#cue"), "Harbor reached")
  await page.tap("#reset")
  await page.waitForFunction(() => +document.querySelector("#seek").value < 30)
  assert.equal(await page.innerText("#cue"), "Departure")
})
console.log("Moonrise Crossing passed pause, scrub, resume, skip and replay.")
