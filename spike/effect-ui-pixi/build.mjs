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
if (!process.argv.includes("--relay")) {
  await page("bench", "bench.ts", `<canvas width="800" height="600"></canvas>`)
  await page("mixed", "mixed.ts", `<div id="app"></div>`)
}
