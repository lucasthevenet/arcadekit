// Looks at frozen moments of the game in headless Chromium. `src/lab/lab.ts` lists what a query may say.
//
//   node scripts/shot.mjs out.png "solo=0&orbit=30,5,3"
//   node scripts/shot.mjs sheet.png "a=kick:4" "a=kick:9" "a=kick:16"      several queries become one contact sheet
//
// --size 640x360   size of each picture        --frames 8    frames blended before the picture is taken
// --columns 3      width of the sheet          --scale 0.6   traced pixels per output pixel, for every query
// --timeout 55     seconds before giving up
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { launch, steady } from "./browser.mjs"

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf("--" + name)
  return i < 0 ? fallback : args.splice(i, 2)[1]
}
const [width, height] = flag("size", "640x360").split("x").map(Number)
const frames = Number(flag("frames", 8))
const patience = Number(flag("timeout", 55)) * 1000
const scale = flag("scale", "0.7")
const columns = Number(flag("columns", 3))
const [out = "lab.png", ...given] = args
const queries = (given.length ? given : [""]).map(q => (/(^|&)scale=/.test(q) ? q : `${q}&scale=${scale}`))

const root = fileURLToPath(new URL("..", import.meta.url))
const folder = mkdtempSync(join(tmpdir(), "kintsugi-"))
// A cache of its own, so several scripts can run at once.
const server = await createServer({ root, cacheDir: join(folder, "vite"), logLevel: "error", server: { port: 0, host: "127.0.0.1", hmr: false, watch: null } })
await server.listen()
const browser = await launch()
let failed = false
try {
  const tab = await browser.newPage({ viewport: { width, height } })
  const still = await steady(tab, frames)
  let broken = ""
  tab.on("console", m => { if (m.type() === "error" && !m.text().includes("404")) console.log(m.text().slice(0, 1500)) })
  tab.on("pageerror", e => { broken ||= e.message })
  tab.on("response", r => { if (r.status() >= 400 && !r.url().includes("favicon")) broken ||= r.status() + " " + r.url() })
  const began = Date.now()
  await tab.goto(server.resolvedUrls.local[0] + "lab.html?" + queries[0])
  const files = []
  for (const [i, query] of queries.entries()) {
    if (i) await tab.evaluate(q => {
      window.lab.go(q)
      window.release()
    }, query)
    let state
    while (!broken && Date.now() - began < patience) {
      state = await tab.evaluate(() => window.lab && { drawn: window.lab.drawn, error: window.lab.error })
      if (state?.error) broken = state.error.slice(0, 3000)
      if (state?.drawn >= frames) break
      await new Promise(done => setTimeout(done, 50))
    }
    if (broken || !(state?.drawn >= frames)) {
      failed = true
      console.log(`Stopped at "${query}":`, broken || `only ${state?.drawn ?? 0} of ${frames} frames after ${patience / 1000} s`)
      break
    }
    files.push(join(folder, i + ".png"))
    await still(files[i])
  }
  if (files.length === 1) copyFileSync(files[0], out)
  if (files.length > 1) {
    const wide = Math.min(columns, files.length)
    const layout = files.map((_, i) => `${(i % wide) * width}_${Math.floor(i / wide) * height}`).join("|")
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...files.flatMap(f => ["-i", f]), "-filter_complex",
      `xstack=inputs=${files.length}:layout=${layout}:fill=black`, "-frames:v", "1", out])
  }
  console.log(`${files.length} of ${queries.length} pictures in ${((Date.now() - began) / 1000).toFixed(1)} s${files.length ? ": " + out : ""}`)
} finally {
  await browser.close()
  await server.close()
  rmSync(folder, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
