import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { art } from "./ferry-art.mjs"

const [bundle, css] = await Promise.all([
  build({ entryPoints: ["packages/arcadekit/test/fixtures/dialogue/dialogue-view.ts"], bundle: true, minify: true, write: false }),
  readFile(new URL("./ferry.css", import.meta.url), "utf8")
])
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Last Ferry · Arcadekit</title>
<style>${css}</style>
${art}
<div id="game"></div>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
await mkdir("dist", { recursive: true })
await writeFile("dist/dialogue.html", html)
console.log("Open dist/dialogue.html in a browser.")
