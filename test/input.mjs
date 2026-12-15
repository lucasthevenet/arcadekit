import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const bundle = await build({ entryPoints: ["test/input.browser.ts"], bundle: true, write: false, globalName: "checks" })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 780, height: 800 } })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.setContent(`<style>body{margin:0}canvas{display:block;width:400px;height:200px;touch-action:pan-y}</style>
    <canvas width="1200" height="600"></canvas><input>`)
  await page.evaluate(() => {
    window.pads = []
    Object.defineProperty(navigator, "getGamepads", { value: () => window.pads })
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const sample = () => page.evaluate(() => checks.sample())
  const touchAction = () => page.locator("canvas").evaluate(el => getComputedStyle(el).touchAction)
  assert.equal(await touchAction(), "none")

  await page.mouse.move(100, 150)
  await page.mouse.down()
  const down = await sample()
  assert.deepEqual(down.commands, ["down"])
  assert.equal(down.input.x, -0.5)
  assert.equal(down.input.y, 0.5)
  assert.ok(down.input.drag)
  await page.mouse.move(500, 220)
  assert.equal((await sample()).input.x, 1)
  await page.mouse.up()
  assert.deepEqual((await sample()).commands, ["up"])
  await page.mouse.move(300, 50)
  await page.evaluate(() => {
    window.scrolled = new Promise(resolve => document.querySelector("canvas").addEventListener("wheel", () => resolve(), { once: true }))
  })
  await page.mouse.wheel(0, -75)
  await page.evaluate(() => window.scrolled)
  assert.equal((await sample()).input.zoom, -0.75)
  assert.equal((await sample()).input.zoom, 0)

  await page.keyboard.down("d")
  assert.equal((await sample()).input.steer, 1)
  await page.locator("input").focus()
  await page.keyboard.up("d")
  await page.keyboard.type("Dad")
  assert.equal(await page.locator("input").inputValue(), "Dad")
  assert.equal((await sample()).input.steer, 0)

  const cdp = await page.context().newCDPSession(page)
  const touch = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints })
  await touch("touchStart", { x: 50, y: 40, id: 1 }, { x: 350, y: 80, id: 2 })
  const both = await sample()
  assert.deepEqual(both.commands, ["tap"])
  assert.equal(both.input.left, -0.5)
  assert.equal(both.input.right, 0.5)
  await touch("touchMove", { x: 250, y: 80, id: 1 }, { x: 250, y: 150, id: 2 })
  const moved = await sample()
  assert.equal(moved.input.left, 1)
  assert.equal(moved.input.right, -0.5)
  await touch("touchCancel")
  const cancelled = await sample()
  assert.equal(cancelled.input.left, 0)
  assert.equal(cancelled.input.right, 0)

  await page.locator("canvas").focus()
  await page.evaluate(() => { window.pads = [{ axes: [0], buttons: [{ pressed: false, value: 0 }] }] })
  await sample()
  await page.evaluate(() => {
    window.pads[0].axes[0] = -0.75
    window.pads[0].buttons[0].pressed = true
  })
  const held = await sample()
  assert.deepEqual(held.commands, ["pad"])
  assert.equal(held.input.walk, -0.75)
  await page.locator("input").focus()
  await sample()
  await page.locator("canvas").focus()
  assert.deepEqual((await sample()).commands, [])
  await page.evaluate(() => { window.pads = [null] })
  assert.equal((await sample()).input.walk, 0)
  await page.evaluate(() => checks.close())
  assert.equal(await page.locator("canvas").getAttribute("tabindex"), null)
  assert.equal(await touchAction(), "pan-y")
  assert.equal(await page.locator("canvas").evaluate(el =>
    el.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", cancelable: true }))), true)

  await page.setContent(await readFile("dist/input.html", "utf8"))
  await page.keyboard.press("Space")
  await page.getByRole("button", { name: "Pause" }).click()
  await page.getByRole("button", { name: "Resume" }).waitFor()
  await page.getByRole("button", { name: "Swap keys" }).click()
  assert.equal(await page.locator("#left").textContent(), "← →")
  await page.setViewportSize({ width: 390, height: 730 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
  console.log("Keyboard focus, pointer capture, wheel, multitouch, simulated gamepad, teardown and Gate Rush passed")
} finally {
  await browser.close()
}
