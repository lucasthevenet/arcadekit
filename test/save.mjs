import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const bundle = await build({ entryPoints: ["test/save.browser.ts"], bundle: true, write: false, globalName: "checks" })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const page = await browser.newPage()
  const origin = "http://localhost"
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.route(origin + "/**", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }))
  await page.goto(origin)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1024 * 1024 })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.equal(await page.evaluate(() => checks.create()), 1)
  await page.reload()
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const expected = [["Race", "paused", 1], ["Pause", "active", 0]]
  assert.deepEqual(await page.evaluate(() => checks.restore()), expected)
  assert.deepEqual(await page.evaluate(() => checks.compete()), ["2", "Conflict"])
  assert.deepEqual(await page.evaluate(() => checks.overflow()), ["QuotaExceeded", 2, 1])
  assert.deepEqual(await page.evaluate(() => checks.restore()), expected)
  await page.evaluate(() => checks.remove())
  assert.deepEqual(errors, [])
  console.log("IndexedDB passed reload, browser restore, concurrent writes, quota failure, recovery and cleanup")
} finally {
  await browser.close()
}
