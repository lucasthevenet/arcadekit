import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { sources } from "./level-sources.mjs"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/level-canvas.ts"
      Effect.runFork(play(${JSON.stringify(sources)}).pipe(Effect.tapError(error =>
        Effect.sync(() => { document.getElementById("phase").textContent = error.message }))))`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/level.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alpine Post · Arcadekit</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f7f4ec;color:#1b384c;font:16px/1.4 system-ui,sans-serif}
main{width:min(94vw,1040px);margin:clamp(18px,5vh,62px) auto}
header,nav,button,.brand,section,label,footer,.score,.bar,.legend,.legend span{display:flex;align-items:center}
header,section,.bar{justify-content:space-between;gap:15px}
.brand,small{font:700 12px/1.4 ui-monospace,monospace;text-transform:uppercase;color:#587181;letter-spacing:.1em}
.brand{gap:10px}
.brand svg{width:30px;height:24px;stroke:none}
header{margin:5px 0 21px}
h1{margin:0;line-height:1.04;font-weight:850;font-size:clamp(38px,5vw,57px);letter-spacing:-.06em}
svg{width:19px;height:19px;stroke:currentColor;stroke-width:2.2;fill:none;stroke-linecap:round;stroke-linejoin:round}
nav{gap:8px}
button{min-height:45px;padding:0 17px;gap:8px;justify-content:center;font:700 15px system-ui,sans-serif;
  background:#fffcf6;color:inherit;border-radius:11px;border:1px solid #c3d0d0;cursor:pointer}
button:hover{filter:brightness(.95)}
#east{background:#c43427;border-color:transparent;color:white}
button[aria-pressed=true]:not(#stop){box-shadow:0 0 0 2px #f7f4ec,0 0 0 4px #d74432}
#stop[aria-pressed=true]{background:#e8eeeb}
#reset{padding:0;width:46px}
article{border-radius:21px;overflow:hidden;box-shadow:0 4px 18px #2228180c;background:#fff}
.view{position:relative}
canvas{display:block;width:100%;height:auto;background:#9bd6ed}
canvas:focus-visible{outline:3px solid #ffe369;outline-offset:-3px}
.score{position:absolute;top:20px;right:20px;background:#fffdf3;gap:10px;font-weight:750;border-radius:22px;padding:9px 16px;
  box-shadow:0 2px 8px #14384722;pointer-events:none}
.score svg{width:22px;color:#d5432b}
section{padding:20px 26px 23px;gap:40px}
.route{flex:1}
.bar{margin-bottom:13px}
strong{font-size:19px;letter-spacing:-.025em}
#phase{font-size:14px;font-variant-numeric:tabular-nums;color:#4d6978}
.track{display:flex;position:relative;gap:4px}
.track div{flex:1;height:13px;background:#e4e9e9;border-radius:3px;position:relative}
.track .active{background:#177871}
.track .queued{background:#f3aa32}
.track .collected:before{content:"";position:absolute;top:3px;left:50%;width:5px;height:8px;border:solid #173445;
  border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)}
.track .active.collected:before{border-color:white}
#marker{position:absolute;top:50%;left:5.28%;width:19px;height:19px;border-radius:50%;box-shadow:0 1px 6px #21324680;
  background:#d2402c;border:3px solid white;transform:translate(-50%,-50%);pointer-events:none}
.camera{padding-left:32px;border-left:1px solid #dce3e2}
label{gap:12px;font-weight:700;font-variant-numeric:tabular-nums;margin-top:8px}
input{width:150px;margin:0;accent-color:#15796f}
output{width:5ch;text-align:right}
footer{justify-content:space-between;gap:10px;margin:17px 2px;color:#4d6978;font-size:14px}
.legend{gap:15px}
.legend span{gap:6px}
.legend i{width:10px;height:10px;border-radius:3px;background:#177871}
.legend span+span i{background:#f3aa32}
.legend span+span+span i{background:#d2402c;border-radius:50%}
@media(max-width:760px){
  header,section,footer{flex-wrap:wrap}
  header{margin-bottom:14px}
  nav,.route,.camera{width:100%;flex:auto}
  button{padding:0 8px;flex:1;min-height:42px}
  #reset{max-width:44px}
  section{padding:17px;gap:18px}
  .camera{border:0;padding-left:0;display:flex;gap:10px;align-items:center}
  label{flex:1;margin:0}
  input{width:100%;min-width:45px}
  .score{font-size:12px;gap:6px;top:8px;right:8px;padding:4px 10px}
  .score svg{width:16px}
  strong{font-size:16px}
  #phase{font-size:12px}
  article{border-radius:15px}
  .bar{gap:5px}
  footer{justify-content:center;text-align:center}
}
@media(max-width:420px){
  button{font-size:14px;gap:4px}
  nav{gap:6px}
  .bar{flex-wrap:wrap}
  #stop svg{display:none}
  .camera small{font-size:10px}
}
</style>
<main>
  <div class="brand">
    <svg viewBox="0 0 32 24" aria-hidden="true"><path fill="#236179" d="M0 22 12 2 24 22Z"/><path fill="#fff" d="M8 12 12 5 16 12 12 10Z"/><path fill="#d24430" d="M13 22 22 8 32 22Z"/></svg>
    Arcadekit &nbsp;/&nbsp; Authored worlds
  </div>
  <header>
    <h1>Alpine Post</h1>
    <nav aria-label="Train controls">
      <button id="west"><svg viewBox="0 0 24 24"><path d="M21 12H3m7-7-7 7 7 7"/></svg>West</button>
      <button id="stop" aria-pressed="true"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>Stop</button>
      <button id="east">East<svg viewBox="0 0 24 24"><path d="M3 12h18m-7-7 7 7-7 7"/></svg></button>
      <button id="reset" aria-label="Reset" title="Reset"><svg viewBox="0 0 24 24"><path d="M3 4v6h6 M3 10a9 9 0 1 1 2 8"/></svg></button>
    </nav>
  </header>
  <article>
    <div class="view">
      <canvas width="2080" height="832" aria-label="Train route. Left or right to travel, Space to stop and R to restart."></canvas>
      <div class="score"><svg viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="3"/><path d="m2 6 10 8 10-8"/></svg>Mail <span><span id="count">0</span> / 5</span></div>
    </div>
    <section>
      <div class="route">
        <div class="bar"><strong id="location" aria-live="polite">Section 1 of 5</strong><span id="phase">Loading…</span></div>
        <div class="track">${sources.map((_, i) => `<div id="zone${i + 1}"></div>`).join("")}<i id="marker"></i></div>
      </div>
      <div class="camera">
        <small id="zoomLabel">Camera zoom</small>
        <label><input type="range" id="zoom" value="100" min="75" max="130" step="5" aria-labelledby="zoomLabel"><output id="scale" for="zoom">100%</output></label>
      </div>
    </section>
  </article>
  <footer>
    <span>Head east to collect all five letters. Use the arrow keys and Space to brake.</span>
    <div class="legend"><span><i></i>Active</span><span><i></i>Scheduled</span><span><i></i>Train</span></div>
  </footer>
</main>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`)
console.log("Open dist/level.html in a browser.")
