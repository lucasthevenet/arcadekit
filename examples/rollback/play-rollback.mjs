import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/rollback/rollback.ts"
      Effect.runFork(play)`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/rollback.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rollback lab · Arcadekit</title>
<style>
  * { box-sizing: border-box }
  body { background: #0b0e17; color: #f1f2fa; font: 15px/1.55 system-ui, sans-serif; margin: 0 }
  main { margin: 4vh auto 76px; width: min(960px, 92vw) }
  header, .controls, label, .legend, .actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap }
  h1 { margin: 2px auto 4px 0; font-size: clamp(30px, 4vw, 46px); letter-spacing: -.05em; line-height: 1.2 }
  small { color: #96a1bd; font: bold 12px monospace; letter-spacing: .14em }
  button { color: inherit; cursor: pointer; border: 1px solid #353b53; background: #1b2031; padding: 10px 16px;
    border-radius: 9px; font: 600 14px system-ui; touch-action: none; user-select: none }
  button:hover:enabled, button:focus-visible { border-color: #b2bad1 }
  button:disabled { opacity: .4; cursor: default }
  button:active:enabled, button.down { background: #4e4353; color: #ffab9b }
  #pause { min-width: 96px; color: #141c24; background: #82e6c5; border-color: transparent }
  .legend { font-size: 14px; color: #b9bfd5; gap: 16px; margin: 14px 0 18px }
  .legend span { display: inline-flex; align-items: center; gap: 7px }
  .legend span::before { content: ""; width: 11px; height: 11px; border-radius: 2px; background: #ff806c }
  .legend span:nth-child(2)::before { background: #6ce5bf }
  .legend span:last-child::before { background: transparent; border: 1px dashed #eee }
  canvas { width: 100%; height: auto; display: block; border-radius: 14px; border: 1px solid #282e42; image-rendering: pixelated }
  dl { display: grid; grid-template-columns: repeat(4,1fr); gap: 16px; margin: 22px 0 }
  dl div { border-left: 2px solid #34384e; padding-left: 14px }
  dt, p { color: #aab1ca }
  dd { font: 600 clamp(18px,2.6vw,28px)/1.4 monospace; margin: 3px 0 0 }
  dd#predicted { color: #ff9987 }
  dd#confirmed { color: #82e6c5 }
  .controls { background: #131827; border: 1px solid #2b3146; padding: 18px; border-radius: 12px; justify-content: space-between }
  label { gap: 10px; flex: 1 1 290px }
  input { flex: 1; min-width: 75px; accent-color: #82e6c5 }
  output { min-width: 60px; font: 14px monospace }
  kbd { color: #b9bfd5; margin-right: 6px; font: 13px monospace }
  p { font-size: 14px }
  @media(max-width:720px) {
    main { margin-top: 20px }
    dl { grid-template-columns: repeat(2,1fr) }
    button { padding: 9px 10px }
    .actions { width: 100%; gap: 6px }
    .actions button { flex: auto }
    .legend { gap: 8px; font-size: 12px }
    #pause { min-width: 75px }
  }
</style>
<main>
  <small>ARCADEKIT / MULTIPLAYER</small>
  <header>
    <h1>Rollback lab</h1>
    <button id="pause">Pause</button><button id="step" disabled>Step</button>
  </header>
  <div class="legend"><span>Coral · You</span><span>Mint · Bot</span><span>Confirmed position</span></div>
  <canvas width="960" height="300" aria-label="Predicted and confirmed race positions"></canvas>
  <dl>
    <div><dt>Predicted tick</dt><dd id="predicted">0</dd></div>
    <div><dt>Confirmed tick</dt><dd id="confirmed">0</dd></div>
    <div><dt>Client rollbacks</dt><dd id="count">0</dd></div>
    <div><dt>Mispredicted ticks</dt><dd id="last">—</dd></div>
  </dl>
  <div class="controls">
    <label>Input delay <input id="delay" type="range" min="0" max="18" value="9"><output id="latency" for="delay"></output></label>
    <div class="actions">
      <button id="KeyA"><kbd>A</kbd> Brake</button>
      <button id="KeyD"><kbd>D</kbd> Accelerate</button>
      <button id="dash"><kbd>Space</kbd> Dash</button>
    </div>
  </div>
  <p>Both clients and the room run in this page at 30 Hz. Increase the delay to see how far ahead Coral predicts.
    Pause and step through a correction: the dashed box is the position the room has confirmed.</p>
</main>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/rollback.html in a browser.")
