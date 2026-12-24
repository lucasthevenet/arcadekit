import { strict as assert } from "node:assert"
import { execSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { beforeAll, expect } from "vitest"
import { test } from "./example-browser.mjs"

const example = fileURLToPath(new URL("../examples/afterglow/", import.meta.url))
const site = "http://afterglow.test/"

beforeAll(() => { execSync("pnpm run build", { cwd: example, stdio: "pipe" }) }, 60_000)

/** How many different colours the page shows. A stage that failed to draw has a handful. */
const colours = async page => {
  const picture = (await page.screenshot()).toString("base64")
  return page.evaluate(async data => {
    const image = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob())
    const canvas = new OffscreenCanvas(64, 36), context = canvas.getContext("2d")
    context.drawImage(image, 0, 0, 64, 36)
    return new Set(new Uint32Array(context.getImageData(0, 0, 64, 36).data.buffer)).size
  }, picture)
}

test("the built page of Afterglow starts, races, pauses and quits on one canvas", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } }), errors = []
  page.setDefaultTimeout(20_000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()) })
  await page.route(url => !url.href.startsWith("data:"), route => {
    const { href, pathname } = new URL(route.request().url())
    if (!href.startsWith(site)) errors.push(href)
    return route.fulfill({ path: `${example}dist${pathname === "/" ? "/index.html" : pathname}` })
  })
  await page.goto(site)

  const canvas = await page.waitForSelector("canvas")
  await page.getByRole("button", { name: /^Umbra/ }).click()
  await page.getByRole("button", { name: /^Race/ }).click()
  const speed = page.locator(".hud .speed strong")
  await expect.poll(async () => Number(await speed.textContent()), { timeout: 30_000 }).toBeGreaterThan(100)
  assert.ok(await colours(page) > 200, "The race is not on the screen")

  await page.keyboard.press("Escape", { delay: 200 })
  await page.getByRole("heading", { name: "Paused" }).waitFor()
  await page.getByRole("button", { name: /^Quit/ }).click()
  await page.getByRole("heading", { name: "Afterglow" }).waitFor()
  assert.ok(await canvas.evaluate(element => element === document.querySelector("canvas")), "A new race opened a new canvas")
  assert.deepEqual(errors, [])
})
