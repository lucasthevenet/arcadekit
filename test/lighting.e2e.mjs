import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

browserTest("lighting", async open => {
  const page = await open(400)
  const errors = []
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  const state = label => page.waitForFunction(label => document.querySelector("output").value === label, label)
  await state("Day · Full detail")
  assert.doesNotMatch(await page.locator("#ui").textContent(), /Loading/)
  const read = () => page.evaluate(() => {
    const gl = document.querySelector("canvas").getContext("webgl2")
    const pixel = new Uint8Array(4)
    gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return [pixel[2], gl.getError()]
  })
  const board = await page.locator("#ui canvas").elementHandle()
  const [day, error] = await read()
  assert.equal(error, 0)
  await page.click("button")
  await page.locator("input").press("End")
  await state("Night · Low detail")
  const [night, error2] = await read()
  assert.equal(error2, 0)
  assert.ok(day > night + 50, [day, night])
  assert.ok(await board.evaluate(canvas => canvas === document.querySelector("canvas")))
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("canvas").waitFor({ state: "detached" })
  assert.deepEqual(errors, [])
})
