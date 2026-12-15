import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright-core"

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const html = await readFile("dist/outbox.html", "utf8")
  const page = await browser.newPage({ viewport: { width: 385, height: 800 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on("pageerror", e => errors.push(e.message))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  await page.route("http://localhost/**", route => route.fulfill({ contentType: "text/html", body: html }))
  await page.goto("http://localhost/")
  const wait = status => page.waitForFunction(s => document.querySelector("#local").textContent.startsWith(s), status)
  await wait("Ready")
  assert.equal(await page.textContent("output"), "IndexedDB")
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await page.click("#sail")
  await wait("pending")
  await page.click("#lose")
  await wait("pending · 1")
  assert.equal(await page.textContent("#award"), "1 stamp")
  await page.reload()
  await wait("pending · 1")
  await page.waitForTimeout(550)
  await page.click("#retry")
  await wait("delivered · 2")
  assert.equal(await page.textContent("#award"), "1 stamp")
  await page.reload()
  await wait("delivered · 2")
  assert.ok(await page.isDisabled("#retry"))
  assert.deepEqual(errors, [])
  console.log("IndexedDB recovered a lost reply across two reloads and issued exactly one stamp")
} finally { await browser.close() }
