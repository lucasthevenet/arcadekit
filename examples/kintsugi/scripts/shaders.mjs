// Checks every shader entry point in a few seconds: includes and binding layouts in Node, then WGSL in Chromium's compiler.
// Usage: node scripts/shaders.mjs [name ...]
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { launch } from "./browser.mjs"

const root = fileURLToPath(new URL("..", import.meta.url))
const folder = root + "src/render/shaders/"
const only = process.argv.slice(2)
const server = await createServer({ root, logLevel: "silent", server: { port: 0, host: "127.0.0.1", hmr: false }, optimizeDeps: { noDiscovery: true } })
await server.listen()
const sources = {}
let failed = 0
for (const file of readdirSync(folder)) {
  if (!file.endsWith(".wgsl") || !/@(fragment|compute|vertex)/.test(readFileSync(folder + file, "utf8"))) continue
  if (only.length && !only.includes(file.replace(".wgsl", ""))) continue
  try {
    const loaded = await server.pluginContainer.load(folder + file)
    sources[file] = JSON.parse((loaded.code ?? loaded).slice("export default ".length)).wgsl
  } catch (e) {
    failed++
    console.log(`${file}: ${e.message}`)
  }
}
const browser = await launch()
try {
  const page = await browser.newPage()
  await page.goto(server.resolvedUrls.local[0] + "scripts/blank.html")
  const results = await page.evaluate(async sources => {
    const device = await (await navigator.gpu.requestAdapter()).requestDevice()
    const out = {}
    for (const [name, code] of Object.entries(sources)) {
      const { messages } = await device.createShaderModule({ code }).getCompilationInfo()
      out[name] = messages.filter(m => m.type === "error").map(m => `${m.lineNum}: ${m.message}\n    ${code.split("\n")[m.lineNum - 1]}`)
    }
    return out
  }, sources)
  for (const [name, errors] of Object.entries(results)) {
    if (errors.length) failed++
    console.log(errors.length ? `${name}\n  ${errors.slice(0, 8).join("\n  ")}` : `ok ${name}`)
  }
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
