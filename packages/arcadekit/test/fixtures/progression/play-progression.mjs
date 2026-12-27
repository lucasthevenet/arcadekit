import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { oceanSprite, sprites } from "./reef-art.mjs"

const [bundle, css] = await Promise.all([
  build({
    stdin: {
      contents: `import { start } from "./packages/arcadekit/test/fixtures/progression/progression-view.ts"
        start()`,
      resolveDir: process.cwd()
    },
    bundle: true, minify: true, write: false
  }),
  readFile(new URL("./reef.css", import.meta.url), "utf8")
])
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reef Runner · Arcadekit</title>
<style>${css}</style>
${sprites}${oceanSprite}
<div id="game"></div>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
await mkdir("dist", { recursive: true })
await writeFile("dist/progression.html", html)
console.log("Open dist/progression.html in a browser.")
