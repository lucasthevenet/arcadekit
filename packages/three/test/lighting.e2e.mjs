import assert from "node:assert/strict"
import { browserTest } from "../../arcadekit/test/example-browser.mjs"

browserTest("lighting", async open => {
  const page = await open(400)
  const errors = []
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  const state = label => page.waitForFunction(label => document.querySelector("output").value === label, label)
  await state("Day · Full detail")
  assert.doesNotMatch(await page.locator("#ui").textContent(), /Loading/)
  // The HTML label can update before the next WebGL draw. Wait for a painted sky.
  const read = async previous => (await page.waitForFunction(previous => {
    const gl = document.querySelector("canvas").getContext("webgl2")
    const pixel = new Uint8Array(4)
    gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    const error = gl.getError()
    if (error) throw new Error("Reading the sky failed with WebGL error " + error)
    return pixel[3] && pixel[2] !== previous ? { blue: pixel[2] } : false
  }, previous)).jsonValue()
  const board = await page.locator("#ui canvas").elementHandle()
  const { blue: day } = await read()
  await page.click("button")
  await page.locator("input").press("End")
  await state("Night · Low detail")
  const { blue: night } = await read(day)
  assert.ok(day > night + 50, [day, night])
  assert.ok(await board.evaluate(canvas => canvas === document.querySelector("canvas")))
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("canvas").waitFor({ state: "detached" })
  assert.deepEqual(errors, [])
}, { from: import.meta.url })
