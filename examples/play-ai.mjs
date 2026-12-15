import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { flowers, width } from "./ai.ts"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/ai-canvas.ts"
      Effect.runFork(play)`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

const sun = '<svg class="sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3M4 4l2 2M18 18l2 2M20 4l-2 2M6 18l-2 2"/></svg>'
const rain = '<svg class="rain" viewBox="0 0 24 24"><path d="M6 15a4.5 4.5 0 1 1 .3-9 6 6 0 0 1 11 1.5A4 4 0 1 1 18 15ZM7 18l-1 3M13 18l-1 3M19 18l-1 3"/></svg>'

await mkdir("dist", { recursive: true })
await writeFile("dist/ai.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pollen Patrol · Arcadekit</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: #faf6ea; color: #293530; font: 16px/1.4 system-ui,sans-serif }
  main { width: min(94vw,1040px); margin: clamp(18px,4.5vh,56px) auto }
  header, nav, .brand, button, .pill, footer, section, ol, li { display: flex; align-items: center }
  .brand, dt, h2 { font: 700 12px/1.4 ui-monospace, monospace; text-transform: uppercase; color: #697263; letter-spacing: .095em }
  svg { width: 19px; height: 19px; stroke-width: 2; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; fill: none }
  .brand svg { width: 27px; height: 25px; stroke: none; margin-right: 10px }
  header { justify-content: space-between; gap: 12px; margin: 4px 0 21px }
  h1 { font-size: clamp(36px,5vw,56px); letter-spacing: -.065em; margin: 0; line-height: 1.1; font-weight: 850 }
  nav { gap: 9px }
  button, .pill { font: 680 15px system-ui,sans-serif; color: inherit; gap: 8px; justify-content: center; white-space: nowrap }
  button { min-height: 45px; padding: 0 14px; background: #fffcf4; cursor: pointer; border: 1px solid #d9d9c9; border-radius: 13px }
  button:hover:enabled { filter: brightness(.96) }
  button:disabled { opacity: .44; cursor: default }
  #weather { background: #ffca49; min-width: 152px; border-color: #efbd3e }
  #pause { background: #244938; color: #fff; min-width: 120px; border-color: #244938 }
  .icon { width: 46px; padding: 0 }
  #weather .sun, #skyBadge .rain, .wet #weather .rain, .wet #skyBadge .sun, #resumeIcon, .paused #pauseIcon { display: none }
  .wet #weather .sun, .wet #skyBadge .rain, .paused #resumeIcon { display: block }
  article { background: #fffef9; border-radius: 24px; box-shadow: 0 6px 18px #5643170b; overflow: hidden }
  .field { position: relative; overflow: hidden; background: #97dfec }
  canvas { display: block; width: 100%; height: auto; touch-action: manipulation }
  button:focus-visible, canvas:focus-visible { outline: 3px solid #bc5620; outline-offset: -3px }
  .pill { position: absolute; top: 19px; border-radius: 24px; padding: 9px 16px; background: #fffdf2f5;
          box-shadow: 0 2px 6px #243f3226; pointer-events: none }
  #skyBadge { left: 20px }
  #skyBadge .sun { color: #eb9214 }
  #jar { right: 20px }
  #jar svg { height: 22px; width: 22px }
  #honey { min-width: 1ch; font-variant-numeric: tabular-nums }
  .bloom { position: absolute; bottom: 5.4%; transform: translateX(-50%); background: #fffdf3; min-height: 37px;
    box-shadow: 0 3px 0 #12382255; padding: 0 14px 0 7px; border-radius: 24px; color: #21372a; border: 0 }
  .bloom[aria-pressed=true] { background: #233e30; color: white; outline: 3px solid #ffe470 }
  .bloom i, li i { display: inline-grid; font-style: normal; place-items: center; font-weight: 800; font-size: 13px;
    width: 24px; height: 24px; border-radius: 50%; background: #e1e9da; color: #344639 }
  .bloom i { background: #ffb1a7 }
  #flower1 i { background: #d3baff }
  #flower2 i { background: #ffcd4d }
  section { justify-content: space-between; padding: 19px 28px 22px; gap: 20px }
  h2, dl, dd, ol { margin: 0 }
  ol { gap: 8px; padding: 0; margin-top: 8px; list-style: none }
  li { gap: 7px; border-radius: 10px; font-size: 15px; font-weight: 650; padding: 7px 13px 7px 8px; color: #657366; background: #f1f4ed }
  li.active { background: #ffedaa; color: #493514 }
  li.active i { background: #ffca36 }
  dl { display: flex; gap: 32px }
  #task { min-width: 222px }
  #time { min-width: 109px }
  dd { margin-top: 11px; font-size: 20px; font-weight: 720; letter-spacing: -.035em; font-variant-numeric: tabular-nums }
  footer { padding: 16px 3px; color: #566956; gap: 7px; font-size: 14px }
  footer span { flex: 1 }
  kbd { background: #fffdf4; border: 1px solid #d9dccb; border-bottom-width: 2px; font: 600 12px system-ui;
        border-radius: 6px; padding: 2px 7px; margin-left: 10px }
  @media(max-width:870px) {
    section { padding: 18px; flex-wrap: wrap }
    dl { flex: 1; justify-content: space-between; gap: 16px }
    #task { min-width: 0 }
    footer kbd, footer b { display: none }
    #time { min-width: 85px }
    dd { font-size: 17px }
    li { padding: 7px; font-size: 14px }
  }
  @media(max-width:760px) {
    header { flex-wrap: wrap; margin-bottom: 14px }
    nav { width: 100%; gap: 6px }
    #pause, #weather { flex: 1; min-width: 0; padding: 0 6px; font-size: 14px; gap: 5px }
    #weather { flex: 1.26 }
    .icon { width: 40px }
    button { min-height: 41px }
    article { border-radius: 16px }
    .pill { top: 8px; padding: 4px 10px; font-size: 12px; gap: 5px }
    #skyBadge { left: 8px }
    #jar { right: 8px }
    .pill svg, #jar svg { width: 15px; height: 15px }
    .bloom { min-height: 28px; width: 28px; padding: 0; bottom: 3.8%; gap: 0 }
    .bloom span { display: none }
    .branches, dl { min-width: 100% }
    section { gap: 13px; padding: 15px }
    ol { gap: 6px }
    li { flex: 1; gap: 5px; justify-content: center; padding: 7px 3px }
    dd { margin-top: 3px }
    dt, h2 { font-size: 11px }
    footer { padding-top: 12px }
  }
  @media(max-width:370px) {
    nav svg { width: 16px }
    #pause svg { display: none }
    li i { width: 18px; height: 18px }
    li { font-size: 13px }
  }
</style>
<main id="game">
  <div class="brand">
    <svg viewBox="0 0 29 26" aria-hidden="true"><path d="M1 4 7 1l6 3v7l-6 3-6-3Z" fill="#f6ac12"/><path d="M15 4 21 1l6 3v7l-6 3-6-3Z" fill="#ffcf40"/><path d="M8 15 14 12l6 3v7l-6 3-6-3Z" fill="#d27c29"/></svg>
    Arcadekit &nbsp;/&nbsp; Agent AI
  </div>
  <header>
    <h1>Pollen Patrol</h1>
    <nav aria-label="Game controls">
      <button id="weather">${rain}${sun}<span id="weatherLabel">Make it rain</span></button>
      <button id="pause"><svg id="pauseIcon" viewBox="0 0 20 20"><path d="M6 4v12M14 4v12" stroke-width="4"/></svg><svg id="resumeIcon" viewBox="0 0 20 20"><path d="M5 3v14l12-7Z" fill="currentColor"/></svg><span id="pauseLabel">Pause</span></button>
      <button id="advance" class="icon" title="Advance one tick while paused" aria-label="Step one tick" disabled><svg viewBox="0 0 24 24"><path d="M5 5v14l10-7ZM19 4v16"/></svg></button>
      <button id="reset" class="icon" title="Reset" aria-label="Reset"><svg viewBox="0 0 24 24"><path d="M3 4v6h6 M3 10a9 9 0 1 1 2 8"/></svg></button>
    </nav>
  </header>
  <article>
    <div class="field">
      <canvas width="2080" height="912" aria-label="Choose a flower with 1, 2 or 3. R changes the weather. Space pauses and N advances one tick."></canvas>
      <div class="pill" id="skyBadge">${sun}${rain}<span id="sky">Sunny</span></div>
      <div class="pill" id="jar">
        <svg viewBox="0 0 24 24" stroke="#ad5717" stroke-width="1.5"><rect x="4" y="6" width="16" height="16" rx="5" fill="#ffb527"/><rect x="4" y="2" width="16" height="5" rx="2" fill="#e18027"/><path d="M5 9h14v4q-3-4-5 1t-4-1-5 1" fill="#fff1a0" stroke="none"/></svg>
        Honey <span id="honey">0</span>
      </div>
      ${["Poppy", "Aster", "Marigold"].map((title, i) => `<button class="bloom" id="flower${i}" style="left:${flowers[i].x * 100 / width}%" aria-label="Flower ${i + 1}, ${title}" aria-pressed="${i === 0}"><i>${i + 1}</i><span>${title}</span></button>`).join("")}
    </div>
    <section>
      <div class="branches">
        <h2>Bee priorities</h2>
        <ol><li id="shelter"><i>1</i>Shelter</li><li id="deliver"><i>2</i>Deliver</li><li id="forage" class="active"><i>3</i>Forage</li></ol>
      </div>
      <dl>
        <div><dt>Current task</dt><dd id="task" aria-live="polite">Flying to flower 1</dd></div>
        <div id="time"><dt>Task time</dt><dd><span id="elapsed">0</span> <span id="unit">ticks</span></dd></div>
      </dl>
    </section>
  </article>
  <footer>
    <span>Pick a flower for the bee. Make it rain to send it home.</span>
    <kbd>1–3</kbd><b>Flower</b><kbd>R</kbd><b>Rain</b><kbd>Space</kbd><b>Pause</b>
  </footer>
</main>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/ai.html in a browser.")
