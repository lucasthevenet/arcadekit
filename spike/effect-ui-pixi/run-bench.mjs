// Throwaway spike: run bench.html in headless Chromium, alternating sides, and summarize.
// node run-bench.mjs [reps=5] [n=500,2000,5000] [frames=360] [extra hash params]
import { writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { launch } from "./browser.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const reps = Number(process.argv[2] ?? 5)
const sizes = (process.argv[3] ?? "500,2000,5000").split(",").map(Number)
const frames = Number(process.argv[4] ?? 360)
const extra = process.argv[5] ? "&" + process.argv[5] : ""
// Cross-origin isolation gives performance.now() 5 us resolution instead of 100 us.
const html = await readFile(join(here, "dist", "bench.html"))
const server = createServer((_req, res) => {
  res.writeHead(200, {
    "content-type": "text/html", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp"
  })
  res.end(html)
}).listen(0)
const url = `http://127.0.0.1:${server.address().port}/bench.html`

const quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const fmt = x => x.toFixed(3)

const browser = await launch()
const runs = []
try {
  for (const n of sizes) for (let rep = 0; rep < reps; rep++) {
    for (const side of rep % 2 ? ["adapter", "ui"] : ["ui", "adapter"]) {
      const context = await browser.newContext({ viewport: { width: 900, height: 700 } })
      const page = await context.newPage()
      page.setDefaultTimeout(120_000)
      const errors = []
      page.on("pageerror", e => errors.push(e.message))
      page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
      const cdp = await context.newCDPSession(page)
      await page.goto(`${url}#side=${side}&n=${n}&frames=${frames}${extra}`)
      await page.waitForFunction(() => window.bench?.warm || window.bench?.done)
      if (!(await page.evaluate(() => crossOriginIsolated))) throw new Error("page is not cross-origin isolated")
      await cdp.send("HeapProfiler.collectGarbage")
      const before = (await cdp.send("Runtime.getHeapUsage")).usedSize
      await page.evaluate(() => window.resume())
      await page.waitForFunction(() => window.bench?.done)
      const raw = (await cdp.send("Runtime.getHeapUsage")).usedSize
      await cdp.send("HeapProfiler.collectGarbage")
      const after = (await cdp.send("Runtime.getHeapUsage")).usedSize
      const bench = await page.evaluate(() => window.bench)
      await context.close()
      if (bench.error || errors.length) throw new Error(side + " " + n + ": " + (bench.error ?? errors.join("\n")))
      const r = bench.result
      const row = {
        side, n, rep, frames: r.total.length,
        total: [quantile(r.total, 0.5), quantile(r.total, 0.95)],
        view: [quantile(r.view, 0.5), quantile(r.view, 0.95)],
        reconcile: [quantile(r.reconcile, 0.5), quantile(r.reconcile, 0.95)],
        render: [quantile(r.render, 0.5), quantile(r.render, 0.95)],
        interval: quantile(r.interval, 0.5),
        gap: r.gap.length ? [quantile(r.gap, 0.5), quantile(r.gap, 0.95)] : undefined,
        heapKiB: (after - before) / 1024, unreclaimedKiB: (raw - before) / 1024, check: r.check
      }
      runs.push(row)
      console.log(`${side.padEnd(7)} n=${String(n).padStart(4)} rep ${rep}  total ${fmt(row.total[0])}/${fmt(row.total[1])}  ` +
        `view ${fmt(row.view[0])}  reconcile ${fmt(row.reconcile[0])}/${fmt(row.reconcile[1])}  render ${fmt(row.render[0])}/${fmt(row.render[1])}  ` +
        `${row.gap ? `gap ${fmt(row.gap[0])}/${fmt(row.gap[1])}  ` : ""}frame ${fmt(row.interval)}ms  heap ${row.heapKiB.toFixed(0)}KiB`)
    }
  }
} finally {
  await browser.close()
  server.close()
}

const lines = ["| side | N | total p50 | total p95 | view p50 | reconcile p50 | reconcile p95 | render p50 | render p95 | frame interval p50 | heap growth after GC |", "|---|---|---|---|---|---|---|---|---|---|---|"]
for (const n of sizes) for (const side of ["ui", "adapter"]) {
  const rows = runs.filter(r => r.n === n && r.side === side)
  const med = pick => quantile(rows.map(pick), 0.5)
  const range = pick => `${fmt(Math.min(...rows.map(pick)))}-${fmt(Math.max(...rows.map(pick)))}`
  lines.push(`| ${side} | ${n} | ${fmt(med(r => r.total[0]))} (${range(r => r.total[0])}) | ${fmt(med(r => r.total[1]))} | ${fmt(med(r => r.view[0]))} | ` +
    `${fmt(med(r => r.reconcile[0]))} | ${fmt(med(r => r.reconcile[1]))} | ${fmt(med(r => r.render[0]))} | ${fmt(med(r => r.render[1]))} | ` +
    `${fmt(med(r => r.interval))} | ${med(r => r.heapKiB).toFixed(0)} KiB (${range(r => r.heapKiB)}) |`)
}
console.log(lines.join("\n"))
const name = "bench-results" + (extra ? "-" + extra.slice(1).replace(/[^a-z0-9]+/gi, "-") : "") + ".json"
await writeFile(join(here, name), JSON.stringify({ reps, frames, runs, table: lines }, null, 1))
console.log("wrote " + name)
