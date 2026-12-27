import assert from "node:assert/strict"
import { Effect } from "effect"
import { Property } from "arcadekit/testing"
import { FlightGame } from "./fixtures/testing/testing.ts"
import { browserTest, soon } from "./example-browser.mjs"

browserTest("testing", async open => {
  const page = await open()
  await page.waitForFunction(() => Number(document.querySelector("#score").textContent) >= 1)
  assert.notEqual(await page.textContent("#lag"), "0 ms")
  await page.selectOption("#link", "clear")
  await page.waitForFunction(() => document.querySelector("#lag").textContent === "0 ms")
  await page.keyboard.down("Space")
  await page.waitForSelector('#status[data-mode="pilot"]')
  await soon(async () => assert.equal(await page.getAttribute("#fly", "aria-pressed"), "true"))
  await page.keyboard.up("Space")
  await soon(async () => assert.equal(await page.getAttribute("#fly", "aria-pressed"), "false"))
  await page.click("#reset")
  await soon(async () => assert.equal(await page.textContent("#status"), "Autopilot"))
  // The button of the page is the stick as well, and whoever takes it is the pilot.
  await page.hover("#fly")
  await page.mouse.down()
  await page.waitForSelector('#status[data-mode="pilot"]')
  await soon(async () => assert.equal(await page.getAttribute("#fly", "aria-pressed"), "true"))
  await page.mouse.up()
  await soon(async () => assert.equal(await page.getAttribute("#fly", "aria-pressed"), "false"))
  await page.click("#check")
  await page.waitForSelector('aside[data-result="passed"]')
  assert.match(await page.textContent("#summary"), /64 runs passed.*No leaks/)
  const phone = await open(385, true)
  await phone.selectOption("#link", "storm")
  await phone.tap("canvas")
  await phone.waitForSelector('#status[data-mode="pilot"]')
  await phone.waitForFunction(() => parseInt(document.querySelector("#lag").textContent) > 400)
  await phone.check("#tight")
  await phone.tap("#check")
  await phone.waitForSelector('aside[data-result="found"]')
  assert.match(await phone.textContent("#summary"), /tick 3.*3 inputs/)
  const replay = await phone.getAttribute("aside", "data-replay")
  // Replay the browser's actual shrink path on Node.
  const error = await Effect.runPromise(Effect.flip(Property.check(FlightGame, {
    roster: ["0"], maxTicks: 40, checkpointEvery: 10, replay,
    invariant: now => Math.abs(now.state.model.velocity) <= 2
  })))
  assert.equal(error.result._tag, "Falsified")
  assert.equal(error.result.shrunkInput.ticks.length, 3)
  assert.equal(error.result.failure.error.tick, 3)
  await phone.uncheck("#tight")
  await phone.tap("#check")
  await phone.waitForSelector('aside[data-result="passed"]')
  assert.equal(await phone.getAttribute("aside", "data-replay"), null)
  assert.ok(await phone.evaluate(() => document.body.scrollWidth <= innerWidth))
}, { keyboard: true })
