import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { lamps } from "./dialogue.ts"
import { buoy, harbor, moss } from "./ferry-art.mjs"

const [bundle, css] = await Promise.all([
  build({ entryPoints: ["examples/dialogue/dialogue-view.ts"], bundle: true, minify: true, write: false }),
  readFile(new URL("./ferry.css", import.meta.url), "utf8")
])
const anchor = `<svg viewBox="0 0 56 56" aria-hidden="true">
  <g fill="none" stroke="currentColor" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="28" cy="10" r="6"/><path d="M28 16V50M17 23H39M6 34Q8 45 28 51Q48 45 50 34M3 41L6 32L14 36M42 36L50 32L53 41"/>
  </g></svg>`
const badge = `<svg viewBox="0 0 44 44" aria-hidden="true">
  <path fill="#b75140" d="M11 23L8 43L17 39L22 44L25 28L28 41L35 37L39 41L33 22Z"/>
  <circle cx="22" cy="18" r="16" fill="#e89e42" stroke="#ffdb83" stroke-width="3"/>
  <path d="M22 5L25 14L35 14L27 20L30 30L22 24L14 30L17 20L9 14L19 14Z" fill="#fff6ae"/></svg>`
const reset = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M4 4V11H11M4 11A8 8 0 1 1 6 18"/></svg>`
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Last Ferry · Arcadekit</title>
<style>${css}</style>
<main>
  <header>
    <h1>${anchor}The Last Ferry</h1>
    <div class="tools">
      <div class="medals" title="Keeper badges">${badge}<span><strong id="badges">0</strong> / 2</span></div>
      <button id="reset" title="Restart (R)" aria-label="Restart">${reset}</button>
    </div>
  </header>
  <article>
    <section id="scene" aria-label="Harbor">
      <div class="ocean">
        ${harbor}
        ${lamps.map(id=>`<button id="${id}" class="lamp" disabled aria-label="Buoy ${id}">${buoy}<span>${id}</span></button>`).join("")}
      </div>
    </section>
    <div class="status" id="status" hidden>
      <span id="task"></span>
      <div id="chart"></div>
    </div>
    <section class="panel" aria-label="Conversation">
      <div class="portrait">${moss}</div>
      <div class="conversation" aria-live="polite">
        <div class="title"><h2>Moss</h2><span id="role">Ferry captain</span></div>
        <p id="line"></p>
      </div>
      <div id="answers"></div>
    </section>
  </article>
  <footer>
    <span id="hint" role="status"></span>
    <span class="keys"><kbd>1</kbd><kbd>2</kbd> Reply <kbd>A</kbd><kbd>B</kbd><kbd>C</kbd> Signal</span>
  </footer>
</main>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
await mkdir("dist", { recursive: true })
await writeFile("dist/dialogue.html", html)
console.log("Open dist/dialogue.html in a browser.")
