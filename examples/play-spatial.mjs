import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/spatial-canvas.ts"
      const game = Effect.runFork(play)
      window.addEventListener("pagehide", () => game.interruptUnsafe(), { once: true })`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/spatial.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orbit survey · Arcadekit</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; color: #122c33; background: #eff2f0; font: 16px/1.5 system-ui, sans-serif }
  main { width: min(94vw, 960px); margin: clamp(18px, 5vh, 60px) auto }
  header, nav, section, label, aside, .brand { display: flex; align-items: center; gap: 12px }
  header, section { justify-content: space-between; flex-wrap: wrap }
  header { margin: 4px 0 22px }
  .brand, small, output { font: bold 12px/1.4 ui-monospace, monospace; color: #506a72; text-transform: uppercase; letter-spacing: .1em }
  .brand::before { content: ""; width: 22px; height: 10px; border: 2px solid #00876c; border-radius: 50%; transform: rotate(-32deg);
    background: radial-gradient(circle at center, #00876c 3px, transparent 4px) }
  h1 { font-size: clamp(36px, 5vw, 52px); margin: 0; line-height: 1.15; letter-spacing: -.06em }
  nav div { padding: 4px; border-radius: 12px; background: #dfe6e5 }
  button { color: #49616a; font: 650 15px system-ui; border: none; padding: 8px 18px;
    background: transparent; cursor: pointer; border-radius: 9px }
  button[aria-pressed=true] { color: #10212e; background: white; box-shadow: 0 2px 6px #09233714 }
  #pause { background: #0d6658; color: white; padding: 12px; min-width: 98px }
  button:hover { text-decoration: underline }
  canvas { border-radius: 18px 18px 0 0; display: block; width: 100%; height: auto; cursor: crosshair;
    background: radial-gradient(ellipse at 56% 50%, #172945, #0a1324 80%) }
  canvas:focus-visible { outline: 2px solid #00876c }
  section { background: white; border-radius: 0 0 18px 18px; padding: 20px 28px; gap: 20px }
  section div:nth-child(2) { min-width: 180px }
  strong { display: block; font-size: 24px; font-variant-numeric: tabular-nums; letter-spacing: -.03em }
  small { display: block }
  label { flex: 0 1 340px; gap: 14px }
  input { width: 100%; min-width: 50px; accent-color: #0d6658 }
  output { letter-spacing: 0; font-size: 15px; min-width: 30px }
  aside { color: #50656d; margin: 18px 0; font-size: 15px }
  @media(max-width:680px) {
    header { margin-top: 10px }
    nav { width: 100%; justify-content: space-between }
    section { padding: 16px; gap: 12px }
    section div:nth-child(2) { min-width: 120px }
    strong { font-size: 20px }
    label { flex-basis: 100% }
  }
  main { display: grid; grid-template-columns: minmax(0,1fr) }
  #ui, .hud { display: contents }
  canvas { grid-area: 3 / 1 }
  section { grid-row: 4 }
</style>
<main>
  <div class="brand">Arcadekit &nbsp;/&nbsp; Spatial queries</div>
  <div id="ui"></div>
  <canvas aria-label="Five planets, each with eight satellites and four moons"></canvas>
  <aside>Click or drag to scan. Gold marks the nearest object in range. Pause the orbits and switch indexes to compare results.</aside>
</main>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/spatial.html in a browser.")
