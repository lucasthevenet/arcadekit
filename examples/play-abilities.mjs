import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const art = {
  Rain: `<g fill="none" stroke="#2283db" stroke-width="5.5" stroke-linecap="round">
    <path d="M22 42l-4 9M35 42l-6 14M47 42l-4 9"/></g>
    <path fill="#83befa" stroke="#2360a2" stroke-width="3" d="M16 39a11 11 0 0 1-1-22 16 16 0 0 1 31 1 11 11 0 0 1 1 22Z"/>
    <path fill="white" d="M9 31Q6 22 18 21Q26 -2 43 19Q54 18 55 30Q44 25 35 31Q25 23 17 32Z"/>`,
  Sunbeam: `<g stroke="#ca721d" stroke-width="5" stroke-linecap="round">${Array.from({ length: 8 }, (_,i) =>
    `<path transform="rotate(${i*45} 32 32)" d="M32 5V10"/>`).join("")}</g>
    <circle cx="32" cy="32" r="16" fill="#ffc246" stroke="#d07a1c" stroke-width="3"/>
    <path d="M22 30Q23 23 30 22" fill="none" stroke="#fff7b0" stroke-width="5" stroke-linecap="round"/>`,
  Bloom: `${Array.from({length:5}, (_,i) => `<ellipse transform="rotate(${i*72} 32 32)" fill="#ff91ab" stroke="#bc4573" stroke-width="2.5" cx="32" cy="18" rx="11" ry="14"/>`).join("")}
    <circle cx="32" cy="32" r="10" fill="#ffcf58" stroke="#ad513d" stroke-width="3"/>
    <circle cx="29" cy="29" r="3.8" fill="#fff8ba"/>`
}
const icon = name => `<svg viewBox="0 0 64 64" aria-hidden="true">${art[name]}</svg>`
const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/abilities-canvas.ts"
      Effect.runFork(play.pipe(Effect.tapError(error =>
        Effect.sync(() => { document.getElementById("hint").textContent = error.message }))))`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/abilities.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Skybloom · Arcadekit</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:linear-gradient(#e7f6f1,#faf9e9);min-height:100vh;color:#153f43;font:16px/1.4 system-ui,sans-serif}
main{width:min(93vw,1060px);margin:0 auto;padding:clamp(20px,4vh,52px) 0}
header,.logo,.stats,.meter,.message,.spells,.spell,.pips,footer,.key,button{display:flex;align-items:center}
header,footer{justify-content:space-between;gap:14px}
header{margin:0 3px 21px}
h1{font:900 clamp(40px,5vw,57px)/1 Georgia,"Bitstream Charter",serif;letter-spacing:-.05em;margin:0}
.logo{gap:12px}
.logo svg{width:56px}
.stats{gap:13px}
button{font:inherit;font-weight:700;color:inherit;cursor:pointer;background:#fffef8;border:1px solid #bfd3c7;
  border-radius:14px;gap:10px;justify-content:center;min-height:46px;padding:0 15px}
button:enabled:hover{filter:brightness(.97)}
button:enabled:active{transform:translateY(1px)}
button:focus-visible{outline:3px solid #135d70;outline-offset:3px}
button:disabled{cursor:default}
[hidden]{display:none!important}
#reset{width:46px;padding:0}
#reset svg{width:24px;height:24px}
.meter{gap:11px;padding:3px 15px 3px 8px;background:#fffef8;border:1px solid #d1dfd1;border-radius:14px;height:46px;
  font-size:15px;font-weight:750;font-variant-numeric:tabular-nums}
.meter svg{width:32px}
.pips{gap:3px}
.pips i{height:16px;width:10px;background:#e2e6d9;border-radius:3px}
.pips i.lit{background:linear-gradient(#ffdf60,#ffac26);box-shadow:inset 0 -2px #e39b2c}
#game{overflow:hidden;border-radius:26px;box-shadow:0 12px 32px #28574b1a,0 2px 4px #28574b12;background:#fffef9}
.stage{position:relative}
canvas{display:block;width:100%;height:auto;aspect-ratio:1080/456;object-fit:cover;object-position:50% 40%;background:#77c3e3}
.islands{position:absolute;inset:0;display:flex}
.islands button{height:100%;width:33.333%;padding:0;background:transparent;border:0}
.islands button:focus-visible{outline:3px dashed #ffffdc;outline-offset:-7px}
.message{justify-content:center;min-height:67px;gap:18px;font-weight:650;padding:10px 15px;text-align:center}
#cancel,#again{border-radius:10px;font-size:14px;min-height:39px;background:#1b615b;color:white;border:0}
.spells{padding:0 25px 25px;gap:16px}
.spell{flex:1;height:86px;gap:14px;border:2px solid var(--edge);border-radius:17px;background:var(--paper);
  text-align:left;justify-content:flex-start;padding:0 20px 0 15px;color:var(--color);position:relative;overflow:hidden}
.spell:enabled{box-shadow:0 4px var(--edge)}
.spell:enabled:hover{filter:saturate(1.3)}
.spell:enabled:active{transform:translateY(3px);box-shadow:none}
.spell:disabled:not(.casting){border-color:#dbe3dd;color:#617275;background:#f1f4ed}
.spell:disabled:not(.casting) svg{opacity:.65;filter:saturate(.8)}
.spell:after{content:"";height:5px;position:absolute;bottom:0;left:0;right:0;background:var(--edge);
  transform:scaleX(var(--progress,0));transform-origin:left}
.spell svg{width:54px;height:54px}
.spell strong{font-size:21px;line-height:1.2;letter-spacing:-.035em}
.spell small{display:block;font-size:14px;font-weight:550;margin-top:3px}
kbd{display:inline-flex;justify-content:center;align-items:center;font:700 14px system-ui,sans-serif;
  border:1px solid #25404233;border-radius:7px;width:28px;height:28px;box-shadow:0 2px #20394026;background:#ffffffa1}
.spell kbd{margin-left:auto}
#Rain{--edge:#5caae4;--paper:#dcf3ff;--color:#135885}
#Sunbeam{--edge:#efb74b;--paper:#fff1ba;--color:#864b13}
#Bloom{--edge:#ea8baa;--paper:#ffdfeb;--color:#923663}
footer{margin:17px 4px 0;color:#506e6e;font-size:14px}
.key{gap:7px}
footer kbd{width:25px;height:23px}
footer kbd:nth-of-type(3){margin-left:11px}
.won .message{color:#16694f}
@media(max-width:850px){
  .spell{padding:0 10px;gap:8px;height:78px}
  .spell svg{width:41px;height:41px}
  .spell strong{font-size:18px}
  .spell small{font-size:13px}
  .spells{gap:10px;padding:0 16px 19px}
  .logo{gap:6px}
  .logo svg{width:40px}
  .key{display:none}
  footer{justify-content:center;text-align:center}
  .meter{gap:7px}
  .meter>span:first-of-type{display:none}
  canvas{aspect-ratio:1080/540}
}
@media(max-width:680px){
  main{width:94%;padding:18px 0}
  header{margin:0 1px 16px;gap:4px}
  .logo svg{width:34px}
  h1{font-size:clamp(28px,7vw,37px)}
  .stats{gap:6px}
  #reset,.meter{height:40px;min-height:40px;border-radius:11px}
  #reset{width:40px}
  .meter{font-size:14px;padding:0 9px 0 5px;gap:4px}
  .meter svg{width:25px}
  .pips{display:none}
  #game{border-radius:19px}
  canvas{aspect-ratio:1080/650}
  .message{min-height:75px;font-size:15px;padding:12px;gap:8px}
  .spells{display:grid;grid-template-columns:repeat(3,1fr);padding:0 12px 17px;gap:8px}
  .spell{flex-direction:column;justify-content:center;padding:4px 0 9px;height:114px;gap:4px;text-align:center;border-radius:14px}
  .spell svg{width:42px;height:42px}
  .spell strong{font-size:clamp(14px,4vw,18px)}
  .spell small{font-size:12px}
  .spell kbd{display:none}
  #cancel,#again{flex-shrink:0;font-size:13px;padding:0 11px}
  footer{margin:14px 12px}
}
@media(max-width:370px){
  .logo svg{width:27px}
  .spells{padding:0 8px 14px;gap:6px}
  .spell small{font-size:11px}
}
</style>
<main>
  <header>
    <div class="logo">
      <svg aria-hidden="true" viewBox="0 0 60 60">
        <path fill="#efab3c" d="M26 3Q27 16 38 17Q28 18 26 31Q24 18 14 17Q24 16 26 3"/>
        <path fill="#268267" d="M28 53Q1 53 3 26Q30 26 28 53"/>
        <path fill="#76ba59" d="M30 53Q27 21 57 15Q62 47 30 53"/>
        <path fill="none" d="M13 36L29 53L48 28" stroke="#e6f6e1" stroke-width="3" stroke-linecap="round"/>
      </svg><h1>Skybloom</h1>
    </div>
    <div class="stats">
      <div class="meter" aria-label="Sunlight">${icon("Sunbeam")}<span>Sunlight</span>
        <div class="pips">${Array.from({length:9},(_,i) => `<i id="pip${i}"></i>`).join("")}</div>
        <span><span id="light">0</span> / 9</span>
      </div>
      <button id="reset" title="Restart (R)" aria-label="Restart">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5V11H10M4 11A8 8 0 1 1 6 18" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </div>
  </header>
  <div id="game">
    <div class="stage">
      <canvas width="2160" height="1300" aria-label="Three floating islands. Select an island and cast a spell."></canvas>
      <div class="islands">${[0,1,2].map(i => `<button id="island${i}"></button>`).join("")}</div>
    </div>
    <div class="message">
      <span id="hint" role="status">Preparing the garden…</span>
      <button id="cancel" hidden>Cancel</button>
      <button id="again" hidden>Play again</button>
    </div>
    <div class="spells">${Object.entries(art).map(([id],i) => `
      <button class="spell" id="${id}" disabled>
        ${icon(id)}
        <span><strong>${id}</strong><small id="${id}State"></small></span>
        <kbd>${i+1}</kbd>
      </button>`).join("")}
    </div>
  </div>
  <footer><span>Tap an island to aim. Grow all three trees to unlock Bloom.</span>
    <span class="key"><kbd>←</kbd><kbd>→</kbd> Aim <kbd>1</kbd>–<kbd>3</kbd> Cast</span></footer>
</main>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`)
console.log("Open dist/abilities.html in a browser.")
