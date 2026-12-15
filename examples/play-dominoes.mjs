import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/dominoes-three.ts"
      Effect.runPromise(play).catch(error => {
        document.querySelector("footer").textContent = "Could not start the 3D demo. Check WebGL 2 support."
        console.error(error)
      })`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/dominoes.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Domino Run · Arcadekit</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: #f6f4ef; color: #172e38; font: 16px/1.4 system-ui,sans-serif }
  main { width: min(94vw,1000px); margin: clamp(20px,4.5vh,56px) auto }
  header, nav, .brand, section, .counter { display: flex; align-items: center; gap: 10px }
  .brand, small { font: 600 12px/1.5 ui-monospace,monospace; letter-spacing: .11em; text-transform: uppercase; color: #50616b }
  .brand i { background: #ec5f38; height: 16px; width: 7px; border-radius: 2px; transform: skew(-22deg); box-shadow: 10px 0 #f0aa2b,20px 0 #28a792; margin: 0 22px 0 4px }
  header { margin: 6px 0 22px; gap: 16px; justify-content: space-between; flex-wrap: wrap }
  h1 { margin: 0; font-size: clamp(38px,5vw,56px); letter-spacing: -.055em; line-height: 1.15 }
  button { background: transparent; border: 1px solid #bdc8c8; padding: 12px 18px; color: inherit;
    font: 650 15px system-ui,sans-serif; cursor: pointer; border-radius: 10px }
  button:hover:enabled { background: #e1e6e5 }
  #push { color: white; background: #116653; border-color: #116653; min-width: 145px }
  #push:hover:enabled { background: #0a5040 }
  #push:disabled { background: #d7e9e0; border-color: transparent; color: #1c6552; cursor: default }
  article { border-radius: 18px; overflow: hidden; background: white; box-shadow: 0 4px 18px #17384e0a }
  canvas { display: block; width: 100%; height: auto; background: #113546; cursor: pointer }
  canvas:focus-visible { outline-offset: -3px; outline: 3px solid #4ac7ac }
  section { padding: 18px 28px; gap: 48px }
  section > div:first-child { flex: 1 }
  section > div:last-child { min-width: 110px }
  strong { display: block; font-size: 26px; font-variant-numeric: tabular-nums; letter-spacing: -.02em }
  .counter { gap: 5px }
  .counter strong { min-width: 1.4em }
  .counter span, footer { color: #50616b }
  .bar { flex: 1; margin: 0 0 0 16px; height: 8px; border-radius: 6px; background: #e8eeed; overflow: hidden }
  #progress { width: 0; height: 100%; background: #1aa78d }
  footer { font-size: 15px; margin-top: 16px }
  @media(max-width:700px) {
    nav { width: 100% }
    button { flex: 1; padding: 11px 4px; font-size: 14px }
    #push { flex: 1.4; min-width: 0 }
    section { gap: 15px; padding: 14px; justify-content: space-between }
    section > div:first-child { flex: none }
    section > div:last-child { min-width: 80px }
    strong { font-size: 20px }
    small { font-size: 10px }
    .bar { display: none }
  }
</style>
<main>
  <div class="brand"><i></i> Arcadekit &nbsp;/&nbsp; Rapier 3D</div>
  <header>
    <h1>Domino Run</h1>
    <nav aria-label="Playback controls">
      <button id="angle">Top view</button>
      <button id="reset">Reset</button>
      <button id="push" disabled>Loading…</button>
    </nav>
  </header>
  <article>
    <canvas width="1080" height="540" aria-label="A winding row of colored dominoes. Press Space to start and R to reset."></canvas>
    <section>
      <div><small>Tiles down</small><div class="counter"><strong id="fallen">0</strong><span>/</span><span id="total">–</span><div class="bar"><div id="progress"></div></div></div></div>
      <div><small>Impacts</small><strong id="hits">0</strong></div>
      <div><small>Time (s)</small><strong id="time">0.00</strong></div>
    </section>
  </article>
  <footer>Tap the board to tip the first tile. With the board focused, press Space to start or R to reset.</footer>
</main>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/dominoes.html in a browser.")
