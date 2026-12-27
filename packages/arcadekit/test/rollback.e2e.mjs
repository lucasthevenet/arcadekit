import assert from "node:assert/strict"
import { browserTest, soon } from "./example-browser.mjs"

browserTest("rollback", async open => {
  const page = await open(1060)
  // The room settles the ticks before Coral's first frame without waiting for one, and from there on it waits.
  await page.waitForFunction(() => Number(document.getElementById("confirmed").textContent) > 20)
  // Coral predicts ahead of what the room has settled, by about the delay the slider asks for.
  assert.ok(await page.evaluate(() =>
    Number(document.getElementById("predicted").textContent) >
      Number(document.getElementById("confirmed").textContent)))
  // Mint's frames always arrive a tick late, so Coral keeps running its own prediction again.
  // A pedal is down for as long as the button is held, wherever the mouse goes, and as with its key.
  const down = () => page.evaluate(() => document.querySelector("#accelerate").classList.contains("down"))
  await page.hover("#accelerate")
  await page.mouse.down()
  await soon(async () => assert.equal(await down(), true))
  await page.mouse.move(5, 5)
  await page.waitForTimeout(100)
  assert.equal(await down(), true)
  await page.mouse.up()
  await soon(async () => assert.equal(await down(), false))
  await page.click("#dash")
  await page.waitForFunction(() => Number(document.getElementById("count").textContent) > 0)

  await page.click("#pause")
  await page.waitForFunction(() => document.getElementById("pause").textContent === "Resume")
  const frozen = await page.textContent("#confirmed")
  await page.waitForTimeout(200)
  assert.equal(await page.textContent("#confirmed"), frozen)
  await page.click("#step")
  await page.waitForFunction(was => document.getElementById("confirmed").textContent !== was, frozen)
  // The lab reads prediction and correction out of Coral's own session, so both lanes really moved.
  assert.ok(await page.evaluate(() =>
    document.querySelector("canvas").getContext("2d").getImageData(400, 170, 1, 1).data[3] === 255))
}, { keyboard: true })
