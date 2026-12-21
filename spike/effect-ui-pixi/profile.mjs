// Throwaway spike: CPU profile of one unminified bench run, to name what bounds each side.
// Not reported as a timing: the profiler slows the work. node profile.mjs ui 5000 [build=data]
import { createServer } from "node:http"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { launch } from "./browser.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const [side = "ui", n = "5000", extra = ""] = process.argv.slice(2)
const bundle = await build({
  entryPoints: [join(here, "bench.ts")], bundle: true, minify: false, write: false, format: "iife",
  define: { "process.env.NODE_ENV": '"production"' }
})
const html = `<!doctype html><canvas width="800" height="600"></canvas><script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>`
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" })
  res.end(html)
}).listen(0)

const browser = await launch()
try {
  const page = await browser.newPage()
  const cdp = await page.context().newCDPSession(page)
  await page.goto(`http://127.0.0.1:${server.address().port}/#side=${side}&n=${n}&frames=240${extra ? "&" + extra : ""}`)
  await page.waitForFunction(() => window.bench?.warm)
  await cdp.send("Profiler.enable")
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 })
  await cdp.send("Profiler.start")
  await page.evaluate(() => window.resume())
  await page.waitForFunction(() => window.bench?.done, null, { timeout: 120_000 })
  const { profile } = await cdp.send("Profiler.stop")
  const lines = html.slice(0, html.indexOf("<script>") + 8).split("\n").length - 1
  const self = new Map()
  const dt = profile.timeDeltas
  const byId = new Map(profile.nodes.map(node => [node.id, node]))
  for (let i = 0; i < profile.samples.length; i++) {
    const node = byId.get(profile.samples[i])
    const { functionName, lineNumber } = node.callFrame
    if (["(idle)", "(program)", "(root)"].includes(functionName)) continue
    const name = (functionName || "(anonymous)") + ":" + (lineNumber - lines + 1)
    self.set(name, (self.get(name) ?? 0) + (dt[i] ?? 0) / 1000)
  }
  const total = [...self.values()].reduce((a, b) => a + b, 0)
  console.log(`${side} n=${n} ${extra} busy ${total.toFixed(0)} ms over 240 frames`)
  for (const [name, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 18)) {
    console.log(`${(100 * ms / total).toFixed(1).padStart(5)}%  ${ms.toFixed(0).padStart(5)} ms  ${name}`)
  }
} finally {
  await browser.close()
  server.close()
}
