import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

/** Bundle one offline HTML file. A body builder receives the bundled script's content hash. */
export async function standalone(name, title, body, css, entry = "examples/" + name + "-view.ts", define = {}) {
  const bundle = await build({ entryPoints: [entry], bundle: true, minify: true, write: false, define })
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Arcadekit</title>
<style>*{box-sizing:border-box}body,h1,h2,p{margin:0}button{font:inherit;color:inherit;cursor:pointer}
button:disabled{cursor:default}button:focus-visible{outline:3px solid currentColor;outline-offset:4px}
[hidden]{display:none!important}${css}</style>
${typeof body === "function" ? body(bundle.outputFiles[0].hash) : body}
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
  await mkdir("dist", { recursive: true })
  await writeFile("dist/" + name + ".html", html)
  console.log("Open dist/" + name + ".html in a browser.")
}
