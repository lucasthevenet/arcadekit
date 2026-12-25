import { strict as assert } from "node:assert"
import { chromium } from "playwright"
import { build, preview } from "vite"
import { afterAll, beforeAll } from "vitest"
import { chromiumPath, softwareWebGPU } from "./chromium.ts"
import { test } from "./example-browser.mjs"

// Exercise the actual package at the same nested URL as the docs gallery. Rules, menus and netcode have tests in Node.
const root = "examples/kintsugi"
const outDir = "../../dist/kintsugi"
let server
beforeAll(async () => {
  await build({ root, base: "./", build: { outDir }, logLevel: "error" })
  server = await preview({ root, base: "/play/kintsugi/", build: { outDir }, preview: { host: "127.0.0.1", port: 0 } })
}, 60_000)
afterAll(() => server?.close())

async function open(browser, viewport, query = "") {
  const page = await browser.newPage({ viewport })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("response", response => {
    if (response.status() >= 400) errors.push(response.url())
  })
  await page.goto(server.resolvedUrls.local[0] + query)
  return { page, errors }
}

test("Kintsugi loads under /play/, draws a duel with WebGPU and returns to the title", { timeout: 150_000 }, async () => {
  const browser = await chromium.launch({ executablePath: chromiumPath, args: softwareWebGPU })
  try {
    // A processor does the work of a graphics card here. It needs half a minute to sculpt the fighters alone, so the
    // picture is small and plain, and nothing may wait for an animation frame.
    const { page, errors } = await open(browser, { width: 320, height: 180 }, "?picture=low")
    const until = (check, given) => page.waitForFunction(check, given, { polling: 100, timeout: 100_000 })
    const drawn = count => until(n => window.kintsugi.drawn >= n, count)
    const shows = screen => until(name => document.querySelector("main").dataset.screen === name, screen)
    const choose = name => page.getByRole("button", { name }).dispatchEvent("click")
    await drawn(1)
    await choose("Training")
    await shows("setup")
    await page.keyboard.press("Enter", { delay: 100 })
    await shows("duel")
    const more = async () => drawn(await page.evaluate(() => window.kintsugi.drawn + 2))
    const pixels = () => page.locator("canvas").evaluate(({ width, height }) => [width, height])
    await more()
    assert.deepEqual(await pixels(), [320, 180])
    await page.setViewportSize({ width: 240, height: 200 })
    await more()
    assert.deepEqual(await pixels(), [240, 200])
    await page.keyboard.press("Escape", { delay: 100 })
    await shows("pause")
    await choose("Leave the lake")
    await shows("title")
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})

test("Kintsugi says what it needs when the browser has no WebGPU device", async ({ browser }) => {
  const { page, errors } = await open(browser, { width: 800, height: 450 })
  await page.getByText("Kintsugi is drawn with WebGPU").waitFor()
  assert.deepEqual(errors, [])
})
