import { createRequire } from "node:module"
import { createServer } from "node:http"
import { writeFileSync } from "node:fs"
const root = "../pr931", here = import.meta.dirname
const require = createRequire(root + "/examples/last-light/package.json"), { chromium } = require("playwright")
const esbuild = createRequire(root + "/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/package.json")("esbuild")
const pnpm = root + "/node_modules/.pnpm/vgpu@0.6.0_three@0.187.0/node_modules"
const swap = { name: "swap", setup(b) { b.onResolve({ filter: /\/api\.ts$/ }, () => ({ path: here + "/" + (process.argv[3] ?? "mini.js") })) } }
const { outputFiles } = await esbuild.build({ entryPoints: [here + "/" + (process.argv[2] ?? "page.js")], bundle: true, format: "iife", write: false, nodePaths: [pnpm, root + "/node_modules"], platform: "browser", plugins: [swap, { name: "same", setup(b) { b.onResolve({ filter: /\/mini\.js$/ }, () => ({ path: here + "/" + (process.argv[3] ?? "mini.js") })) } }], target: "esnext" })
const server = createServer((q, r) => { r.setHeader("content-type", q.url === "/p.js" ? "text/javascript" : "text/html"); r.end(q.url === "/p.js" ? outputFiles[0].text : "<!doctype html><script src=/p.js></script>") }).listen(0)
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader", "--enable-features=Vulkan,UseSkiaRenderer", "--use-vulkan=swiftshader", "--use-angle=swiftshader"] })
try {
  const page = await browser.newPage(); page.on("console", m => console.error("page:", m.text())); page.on("pageerror", e => console.error(e))
  await page.goto(`http://localhost:${server.address().port}/`); const out = await page.evaluate(() => window.go())
  for (const k of ["cubes", "world"]) if (out[k]) { writeFileSync(`${here}/${k}.png`, Buffer.from(out[k].split(",")[1], "base64")); delete out[k] }
  if (out.shader) { writeFileSync(here + "/cubes.wgsl", out.shader); delete out.shader }
  writeFileSync(here + "/out.json", JSON.stringify(out, null, 1))
  for (const [k, v] of Object.entries(out)) if (k === "phases" || k === "checks") for (const [n, p] of Object.entries(v)) console.log(k, "|", n, "|", JSON.stringify(p)); else console.log(k, "|", JSON.stringify(v))
} finally { await browser.close(); server.close() }
