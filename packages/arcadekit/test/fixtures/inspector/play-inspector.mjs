import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./packages/arcadekit/test/fixtures/inspector/inspector.ts"
      const run = Effect.runFork(play(document.getElementById("app")))
      window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})
await mkdir("dist", { recursive: true })
await writeFile("dist/inspector.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Couriers · Arcadekit Inspector</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: #e8edea; color: #152631; font: 16px/1.6 system-ui, sans-serif }
  #app { min-height: 100dvh; margin-right: 492px; padding: 32px; display: grid; place-items: center }
  main { max-width: 600px; width: 100% }
  header { font: bold 12px monospace; letter-spacing: .16em; color: #23715b }
  h1 { font-size: clamp(42px, 5vw, 64px); letter-spacing: -.055em; line-height: 1.15; margin: 12px 0 24px }
  [data-arcadekit-surface] { display: block; width: 100%; border-radius: 12px; box-shadow: 0 10px 24px #162a351c }
  [data-arcadekit-surface]:focus { outline: 2px solid #329c7f; outline-offset: 4px }
  ul { display: flex; flex-wrap: wrap; gap: 12px 24px; padding: 0; list-style: none; font-size: 14px; margin: 25px 0 }
  kbd { display: inline-block; background: #fff; padding: 2px 8px; font: 600 13px/1.5 monospace;
    border: 1px solid #bdcbc6; border-bottom-width: 3px; border-radius: 6px; margin-right: 3px }
  p { color: #42535d; max-width: 55ch; margin: 0 }
  @media (max-width: 940px) { #app { margin-right: 0; align-items: start; padding: 24px } }
</style>
<div id="app">
  <noscript>This page needs JavaScript.</noscript>
</div>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/inspector.html in a browser.")
