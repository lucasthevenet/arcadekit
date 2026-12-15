import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { chromium, firefox, webkit, devices } from "playwright-core"

const headless = process.env.HEADED !== "1"
const targets = [
  { id: "chromium", engine: chromium }, { id: "firefox", engine: firefox }, { id: "webkit", engine: webkit },
  { id: "android-emulated", engine: chromium, device: "Pixel 5" },
  { id: "ios-emulated", engine: webkit, device: "iPhone 13" }
]

function executable(engine) {
  const path = process.env[engine.name().toUpperCase() + "_PATH"]
  if (path) return path
  if (engine === chromium && existsSync("/usr/bin/chromium")) return "/usr/bin/chromium"
}

async function exercise(target, origin, run, entry, timeout) {
  const { engine, device } = target
  const browser = await engine.launch({ executablePath: executable(engine), headless })
  try {
    entry.version = browser.version()
    const page = await browser.newPage(device ? devices[device] : { viewport: { width: 1280, height: 860 } })
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    page.on("crash", () => errors.push("Page crashed"))
    page.on("request", request => {
      const url = new URL(request.url())
      if (/^https?:$/.test(url.protocol) && url.origin !== origin) errors.push("Unexpected request to " + url.origin)
    })
    const timer = setTimeout(() => { void page.close().catch(() => {}) }, timeout)
    try {
      entry.results = await run({ page, origin, target, entry })
      assert.deepEqual(errors, [], "Browser errors: " + errors.join(", "))
    } finally {
      clearTimeout(timer)
    }
  } finally {
    await browser.close()
  }
}

/** Isolate each target. A failed launch must leave evidence and fail the overall run. */
export async function matrix({ name, target, files, timeout = 90_000, run }) {
  const selected = targets.filter(item => !target || item.id === target)
  assert.ok(selected.length, "Unknown target. Choose " + targets.map(t => t.id).join(", "))
  const server = createServer((req, res) => {
    const file = files.get(req.url)
    if (file) res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "no-store" }).end(file.body)
    else res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const origin = `http://127.0.0.1:${server.address().port}`
  const output = `dist/validation/${name}${target ? "-" + target : ""}.json`
  const report = { started: new Date().toISOString(), node: process.version, platform: process.platform, rows: [] }
  try {
    await mkdir("dist/validation", { recursive: true })
    for (const item of selected) {
      const row = {
        target: item.id, engine: item.engine.name(), deviceProfile: item.device ?? null,
        environment: item.device ? "emulation" : headless ? "headless" : "headed", passed: false
      }
      report.rows.push(row)
      try {
        await exercise(item, origin, run, row, timeout)
        row.passed = true
        console.log(`PASS ${item.id} / ${row.version}`, row.results.summary)
      } catch (error) {
        row.error = String(error).slice(0, 2500)
        console.error("FAIL", item.id, row.error)
        process.exitCode = 1
      }
      await writeFile(output, JSON.stringify(report, null, 2) + "\n")
    }
    console.log("Saved", output)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
