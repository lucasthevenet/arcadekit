import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { once } from "node:events"
import { afterAll, beforeAll, describe, test } from "vitest"
import { chromiumPath } from "../../packages/arcadekit/test/chromium.ts"
import { chromium, firefox, webkit, devices } from "playwright"
import { targets } from "./targets.ts"

const engines = { chromium, firefox, webkit }

function executable(engine) {
  return engine === chromium ? chromiumPath : process.env[engine.name().toUpperCase() + "_PATH"]
}

async function exercise(target, origin, run, entry, timeout) {
  const { device } = target
  const engine = engines[target.engine]
  const browser = await engine.launch({ executablePath: executable(engine), headless: entry.headless })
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
export function matrix({ name, files, timeout = 90_000, run }) {
  const target = process.env.VALIDATION_TARGET
  const selected = targets.filter(item => !target || item.id === target)
  assert.ok(selected.length, "Unknown target. Choose " + targets.map(t => t.id).join(", "))
  const server = createServer((req, res) => {
    const file = files.get(req.url)
    if (file) res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "no-store" }).end(file.body)
    else res.writeHead(404).end()
  })
  const output = `dist/validation/${name}${target ? "-" + target : ""}.json`
  const report = {
    started: new Date().toISOString(), node: process.version, platform: process.platform,
    commit: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID, rows: []
  }

  describe(name, { concurrent: false }, () => {
    beforeAll(async () => {
      await mkdir("dist/validation", { recursive: true })
      server.listen(0, "127.0.0.1")
      await once(server, "listening")
    })
    afterAll(() => {
      server.close()
      server.closeAllConnections()
    })

    for (const item of selected) {
      test(item.id, { timeout: timeout + 45_000 }, async () => {
        const origin = `http://127.0.0.1:${server.address().port}`
        const headless = !["1", item.engine].includes(process.env.HEADED)
        const row = {
          target: item.id, engine: item.engine, deviceProfile: item.device,
          headless, environment: item.device ? "emulation" : headless ? "headless" : "headed", passed: false
        }
        report.rows.push(row)
        try {
          await exercise(item, origin, run, row, timeout)
          row.passed = true
          console.log(item.id, row.version, row.results.summary)
        } catch (error) {
          row.error = String(error).slice(0, 2500)
          throw error
        } finally {
          await writeFile(output, JSON.stringify(report, null, 2) + "\n")
        }
      })
    }
  })
}
