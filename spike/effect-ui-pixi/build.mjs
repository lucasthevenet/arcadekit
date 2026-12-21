// Throwaway spike: bundle each page as one offline HTML file in spike/effect-ui-pixi/dist.
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const here = dirname(fileURLToPath(import.meta.url))

async function page(name, entry, body) {
  const bundle = await build({
    entryPoints: [join(here, entry)], bundle: true, minify: true, write: false, format: "iife",
    define: { "process.env.NODE_ENV": '"production"' }
  })
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${name}</title>
<style>body{margin:0;background:#0c1121;display:grid;place-items:center;min-height:100vh}canvas{display:block}</style>
${body}
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></html>`
  await mkdir(join(here, "dist"), { recursive: true })
  await writeFile(join(here, "dist", name + ".html"), html)
  console.log("wrote dist/" + name + ".html", (html.length / 1024).toFixed(0) + " KiB")
}

await page("relay", "relay-pixi.ts", `<canvas width="480" height="160" aria-label="Wind Relay"></canvas>`)
// Round 3. The game's own CSS for its overlay HTML, in the canvas's logical pixels.
const overlayCss = `<style>
#app{font:12px system-ui,sans-serif;color:#fff}
.chat{position:absolute;right:8px;bottom:8px;width:168px;margin:0;display:grid;gap:2px}
.chat ul{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.chat li{background:#071c2bb3;padding:1px 5px;border-radius:3px}
.chat input{box-sizing:border-box;width:100%;font:inherit;color:#fff;background:#071c2bcc;border:1px solid #527692;border-radius:4px;padding:3px 6px}
.menu{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:6px;background:#071c2bdb}
.menu h2{margin:0 0 4px;font-size:22px}
.menu button{font:inherit;font-weight:600;min-width:120px;padding:4px 12px;border:0;border-radius:4px;background:#7cedcf;color:#071c2b}
.menu button:focus-visible{outline:2px solid #fff;outline-offset:2px}
</style><div id="app"></div>`
await page("overlay", "relay-overlay.ts", overlayCss)
// Round 4. The same game CSS, so the shots compare.
await page("layers", "relay-layers.ts", overlayCss)
if (!process.argv.includes("--relay")) {
  await page("bench", "bench.ts", `<canvas width="800" height="600"></canvas>`)
  await page("mixed", "mixed.ts", `<div id="app"></div>`)
}
