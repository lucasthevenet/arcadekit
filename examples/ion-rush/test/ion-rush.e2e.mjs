import { strict as assert } from "node:assert"
import { build, preview } from "vite"
import { test } from "../../../packages/arcadekit/test/example-browser.mjs"

// WebGL shader and framebuffer errors can leave a working HUD over a blank race.
async function checkDraw(page) {
  await page.waitForSelector('[data-screen="race"] .hud')
  const frame = await page.locator("canvas").evaluateAll(async canvases => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    // The surface has a transparent Canvas layer above the WebGL world.
    const gl = canvases.map(canvas => canvas.getContext("webgl2")).find(Boolean)
    if (!gl) throw new Error("The race did not open a WebGL canvas")
    const canvas = gl.canvas
    return {
      error: gl.getError(),
      width: gl.drawingBufferWidth,
      height: gl.drawingBufferHeight,
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight
    }
  })
  assert.equal(frame.error, 0, "WebGL error after drawing the race")
  assert.ok(frame.width >= frame.cssWidth && frame.height >= frame.cssHeight, "Undersized race canvas")
  const aspect = frame.cssWidth / frame.cssHeight
  assert.ok(Math.abs(frame.width - frame.height * aspect) <= 0.5 * (1 + aspect), "Stretched race canvas")
}

// Exercise the built package under a nested URL.
// The Story suite drives the race clock through all three laps in Node.
test("Ion Rush loads under /play/, handles a touch start and returns to the menu", async ({ browser }) => {
  const root = "examples/ion-rush"
  const base = "/play/ion-rush/"
  const outDir = "../../dist/ion-rush"
  await build({ root, base: "./", build: { outDir }, logLevel: "error" })
  const server = await preview({ root, base, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } })
  try {
    const page = await browser.newPage({ hasTouch: true, viewport: { width: 800, height: 450 } })
    const errors = []
    page.on("console", message => {
      if (message.type() === "error") errors.push(message.text())
    })
    page.on("pageerror", error => errors.push(error.message))
    page.on("response", response => {
      if (response.status() >= 400) errors.push(response.url())
    })
    const theme = page.waitForResponse(response => response.url().endsWith(base + "menu.mp3"))
    await page.goto(server.resolvedUrls.local[0])
    await page.getByRole("button", { name: "Mute", exact: true }).tap()
    await page.getByRole("button", { name: "Unmute" }).tap()
    await page.getByRole("button", { name: /controls/i }).tap()
    await page.getByRole("button", { name: /back/i }).tap()
    assert.ok((await theme).ok())
    const music = page.waitForResponse(response => response.url().endsWith(base + "music.mp3"))
    await page.getByRole("button", { name: /start race/i }).tap()
    await checkDraw(page)
    assert.ok((await music).ok())
    await page.getByRole("button", { name: "Accelerate" }).waitFor()
    assert.equal(await page.locator(".thumbs button").count(), 5)
    await page.getByRole("button", { name: "Pause" }).tap()
    await page.waitForSelector('[data-screen="pause"]')
    assert.equal(await page.locator(".thumbs button").count(), 0)
    await page.getByRole("button", { name: /resume/i }).tap()
    await page.getByRole("button", { name: "Boost" }).waitFor()
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: /main menu/i }).tap()
    await page.waitForSelector('[data-screen="title"]')
    assert.equal(await page.locator(".hud").count(), 0)
    // The surface lives with the page and reuses its renderers on the next grid.
    const canvases = await page.locator("canvas").count()
    await page.getByRole("button", { name: /start race/i }).tap()
    await checkDraw(page)
    assert.equal(await page.locator("canvas").count(), canvases)

    // Simulate a WebGL 2 phone without renderable floating-point textures.
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype
      const getExtension = gl.getExtension
      gl.getExtension = function (name) {
        if (name === "EXT_color_buffer_float" || name === "EXT_color_buffer_half_float") return null
        return getExtension.call(this, name)
      }
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.getByRole("button", { name: /start race/i }).tap()
    await checkDraw(page)
    await page.setViewportSize({ width: 844, height: 390 })
    await checkDraw(page)
    assert.deepEqual(errors, [])
  } finally {
    await server.close()
  }
})
