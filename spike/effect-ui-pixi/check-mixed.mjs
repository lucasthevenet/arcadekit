// Throwaway spike: does one mount with a composite DOM + Pixi host draw and update both?
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { launch } from "./browser.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const browser = await launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", e => errors.push(e.message))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  await page.setContent(await readFile(join(here, "dist", "mixed.html"), "utf8"))
  await page.waitForFunction(() => window.move)
  await page.waitForTimeout(300)
  // Pixel under the dot, read back from the WebGL canvas.
  const pixel = (x, y) => page.evaluate(([x, y]) => {
    const canvas = document.querySelector("canvas")
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl")
    const out = new Uint8Array(4)
    gl.readPixels(x, canvas.height - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out)
    return [...out]
  }, [x, y])
  const before = { hud: await page.textContent("#hud"), at40: await pixel(40, 60), at200: await pixel(200, 60) }
  await page.evaluate(() => window.move(200, "moved"))
  await page.waitForTimeout(100)
  const after = { hud: await page.textContent("#hud"), at40: await pixel(40, 60), at200: await pixel(200, 60) }
  console.log(JSON.stringify({ before, after, dom: await page.evaluate(() => document.querySelector("#app").innerHTML) }))
  await page.locator("main").screenshot({ path: join(here, "shots", "mixed.png") })
  assert.equal(before.hud, "HTML HUD: start")
  assert.equal(after.hud, "HTML HUD: moved")
  assert.deepEqual(before.at40.slice(0, 3), [255, 48, 96])
  assert.deepEqual(after.at200.slice(0, 3), [255, 48, 96])
  assert.notDeepEqual(after.at40.slice(0, 3), [255, 48, 96])
  assert.deepEqual(errors, [])
  console.log("mixed ok: one mount, HTML text and a Pixi circle both follow setProps")
} finally {
  await browser.close()
}
