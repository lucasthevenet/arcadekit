import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/navigation-canvas.ts"
      const game = Effect.runFork(play)
      window.addEventListener("pagehide", () => game.interruptUnsafe(), { once: true })`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/navigation.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Harbor Pilot · Arcadekit</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: #f4f4ec; color: #14364a; font: 16px/1.4 system-ui,sans-serif }
  main { width: min(94vw,1000px); margin: clamp(20px,4.5vh,56px) auto }
  .brand, header, nav, section, label, button, footer, .controls, .metric { display: flex; align-items: center }
  .brand, small { font: 650 12px/1.5 ui-monospace,monospace; text-transform: uppercase; color: #486475; letter-spacing: .09em }
  .brand { gap: 10px }
  svg { width: 19px; height: 19px; stroke-width: 2; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; fill: none }
  .brand svg { width: 29px; height: 24px; color: #168483 }
  header { justify-content: space-between; flex-wrap: wrap; gap: 12px; margin: 4px 0 20px }
  h1 { font-size: clamp(36px,5vw,54px); letter-spacing: -.055em; margin: 0; line-height: 1.1 }
  nav { gap: 10px }
  button { gap: 8px; font: 650 15px system-ui,sans-serif; cursor: pointer; color: inherit; padding: 12px 18px;
    background: transparent; border: 1px solid #bdccca; border-radius: 10px; justify-content: center }
  button:hover:enabled { background: #deebe8 }
  #sail { background: #104e5d; color: #fff; min-width: 125px; border-color: transparent }
  #sail:hover:enabled { background: #0b6670 }
  #sail:disabled { background: #8d5544; cursor: default }
  canvas { border-radius: 18px 18px 0 0 }
  section { border-radius: 0 0 18px 18px; background: #fff; box-shadow: 0 4px 16px #142e4409 }
  canvas { display: block; width: 100%; height: auto; cursor: crosshair; touch-action: manipulation; background: #19889c }
  canvas:focus-visible { outline: 3px solid #ffc55d; outline-offset: -3px }
  section { justify-content: space-between; gap: 20px; padding: 18px 24px }
  .controls { padding: 4px; background: #eaf0ee; border-radius: 12px }
  .controls button { font-size: 14px; padding: 10px 12px; border: none; border-radius: 9px }
  .controls button[aria-pressed=true] { background: white; box-shadow: 0 2px 5px #122f4326 }
  .controls svg { color: #116974 }
  .metric { flex-direction: column; align-items: start }
  strong { font-size: 21px; letter-spacing: -.03em; font-variant-numeric: tabular-nums }
  .controls + .metric { min-width: 106px }
  label { font-weight: bold; gap: 10px }
  input { width: 128px; accent-color: #13796c; margin: 0 }
  footer { gap: 10px; margin: 16px 2px; font-size: 14px; color: #415f6a; flex-wrap: wrap }
  #hint { flex: 1 }
  main:has(#flag[aria-pressed=false]) #hint span:last-child,
  main:has(#flag[aria-pressed=true]) #hint span:first-child { display: none }
  footer svg { color: #267a94; width: 24px }
  @media(max-width:860px) {
    section { flex-wrap: wrap; padding: 14px; gap: 14px }
    .controls { width: 100%; order: 1 }
    .controls button { flex: 1 }
    input { width: 90px }
  }
  @media(max-width:550px) {
    header { margin-bottom: 14px }
    nav { width: 100% }
    nav button { flex: 1; padding: 10px }
    #sail { flex: 1.4 }
    small { font-size: 10px }
    strong { font-size: 18px }
    .controls + .metric { min-width: 85px }
    section { gap: 12px }
    .metric:last-child { flex-direction: row; align-items: center; width: 100%; gap: 12px }
    label { flex: 1 }
    input { width: 100% }
    #hint { flex-basis: 100% }
  }
  main { display: grid; grid-template-columns: minmax(0,1fr) }
  #ui, .hud { display: contents }
  canvas { grid-area: 3 / 1 }
  section { grid-row: 4 }
</style>
<main>
  <div class="brand">
    <svg viewBox="0 0 28 24" aria-hidden="true"><path d="M2 17 Q5 14 8 17 T14 17 T20 17 T26 17M2 22 Q5 19 8 22 T14 22 T20 22 T26 22"/><path d="M3 13 13 1V13Z" fill="#ef643a" stroke="none"/><path d="M16 3 24 13H16Z" fill="currentColor" stroke="none"/></svg>
    Arcadekit &nbsp;/&nbsp; Navigation
  </div>
  <div id="ui"></div>
  <canvas width="2000" height="1000" aria-label="Harbor map. Use the arrow keys and Enter to edit. Space toggles sailing and R resets."></canvas>
  <footer><span id="hint"><span>Tap water to add or remove a buoy.</span><span>Tap open water to move the finish flag.</span></span>
    <svg viewBox="0 0 24 20" aria-hidden="true"><path d="M1 6q3-4 6 0t6 0t6 0t4 0M1 13q3-4 6 0t6 0t6 0t4 0"/></svg>Reefs cost 4× to cross
  </footer>
</main>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/navigation.html in a browser.")
