import { strict as assert } from "node:assert"
import { chromium } from "playwright"
import { build, preview } from "vite"
import { afterAll, beforeAll } from "vitest"
import { chromiumPath } from "./chromium.ts"
import { test } from "./example-browser.mjs"

// Exercise the actual package at the same nested URL as the docs gallery. The rules of the ride are tested in Node.
const root = "examples/last-light"
const base = "/play/last-light/"
const outDir = "../../dist/last-light"
const software = [
  "--enable-unsafe-webgpu", "--enable-unsafe-swiftshader",
  ...(process.platform === "linux"
    ? ["--enable-features=Vulkan,UseSkiaRenderer", "--use-vulkan=swiftshader", "--use-angle=swiftshader"]
    : [])
]

let server
beforeAll(async () => {
  await build({ root, base: "./", build: { outDir }, logLevel: "error" })
  server = await preview({ root, base, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } })
}, 60_000)
afterAll(() => server?.close())

async function open(browser, init) {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text())
  })
  if (init) await page.addInitScript(init)
  await page.goto(server.resolvedUrls.local[0])
  return { page, errors }
}

// A software renderer may need seconds for one picture, so every step waits for what the page shows and never for a
// time. Making the road is most of the work. The limits only end a run that hangs, also on a machine that is busy.
test("Last Light loads under /play/, rides, pauses and returns to the roads", async () => {
  const browser = await chromium.launch({ executablePath: chromiumPath, args: software })
  try {
    const { page, errors } = await open(browser)
    page.setDefaultTimeout(200_000)
    await page.getByRole("button", { name: /start/i }).waitFor()
    await page.keyboard.press("Enter")
    await page.waitForSelector('[data-screen="ride"] .hud')
    const canvas = await page.waitForSelector("main > [data-arcadekit-surface] canvas")
    assert.deepEqual(await canvas.boundingBox(), { x: 0, y: 0, ...page.viewportSize() })
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: /ride on/i }).click()
    await page.waitForSelector('[data-screen="ride"]')
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: /roads/i }).click()
    await page.getByRole("button", { name: /cape road/i }).waitFor()
    assert.equal(await page.locator("canvas").count(), 1)
    assert.ok(await canvas.evaluate(element => element.isConnected))
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}, 240_000)

test("Last Light says why there is no picture", async ({ browser }) => {
  const without = await open(browser, () => Object.defineProperty(Navigator.prototype, "gpu", { value: undefined }))
  await without.page.getByRole("alert").filter({ hasText: "has no WebGPU" }).waitFor()
  assert.equal(await without.page.getByRole("button", { name: /start|try again/i }).count(), 0)
  assert.deepEqual(without.errors, [])

  const refused = await open(browser, () => {
    Object.defineProperty(Navigator.prototype, "gpu", { value: { requestAdapter: async () => null } })
  })
  await refused.page.getByRole("alert").filter({ hasText: "could not start the graphics card" }).waitFor()
  await refused.page.getByRole("button", { name: /try again/i }).waitFor()
  assert.deepEqual(refused.errors, [])
})
