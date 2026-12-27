import { strict as assert } from "node:assert"
import { build, preview } from "vite"
import { test } from "../../../packages/arcadekit/test/example-browser.mjs"

// Exercise the actual package at the same nested URL as the docs gallery.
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
    page.on("pageerror", error => errors.push(error.message))
    page.on("response", response => {
      if (response.status() >= 400) errors.push(response.url())
    })
    await page.goto(server.resolvedUrls.local[0])
    await page.getByRole("button", { name: /controls/i }).tap()
    await page.getByRole("button", { name: /back/i }).tap()
    const music = page.waitForResponse(response => response.url().endsWith(base + "music.mp3"))
    await page.getByRole("button", { name: /start race/i }).tap()
    await page.waitForSelector("canvas")
    assert.ok((await music).ok())
    await page.getByRole("button", { name: "Pause" }).tap()
    await page.getByRole("button", { name: /resume/i }).tap()
    await page.waitForSelector('[data-screen="race"]')
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: /main menu/i }).tap()
    await page.waitForSelector('[data-screen="title"]')
    assert.equal(await page.locator("canvas").count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await server.close()
  }
})
