import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { sprites } from "./moonbrew-art.mjs"

const [bundle, css] = await Promise.all([
  build({ entryPoints: ["packages/arcadekit/test/fixtures/inventory/inventory-view.ts"], bundle: true, minify: true, write: false }),
  readFile(new URL("./moonbrew.css", import.meta.url), "utf8")
])
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Moonbrew · Arcadekit</title>
<style>${css}</style>
${sprites}
<div id="game"></div>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
await mkdir("dist", { recursive: true })
await writeFile("dist/inventory.html", html)
console.log("Open dist/inventory.html in a browser.")
