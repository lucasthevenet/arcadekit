import { standalone } from "./standalone.mjs"

await standalone("profiling", "Peg Drop", `
<main>
  <article>
    <header>
      <div>
        <div class="label"><i></i> ARCADEKIT <b>/</b> PROFILING</div>
        <h1>Peg <em>Drop</em></h1>
      </div>
      <div class="score"><span>LIVE SCORE</span><output id="score">000000</output></div>
    </header>
    <div class="board"><canvas tabindex="0" aria-label="Pegboard. Tap to drop a marble or press space for a burst."></canvas></div>
    <section>
      <div><strong>Tap the board to drop a marble.</strong>
        <p id="hint">Aim for the gold slot. Press <kbd>Space</kbd> for a burst.</p>
      </div>
      <button id="burst" disabled><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
       <circle cx="6" cy="8" r="4"/><circle cx="17" cy="6" r="4"/><circle cx="13" cy="17" r="4"/></svg>Burst ×20</button>
    </section>
    <footer>Open <b>Profile</b> and select a bar to pause on that tick. Toggle <b>Collisions</b> to see the solver outlines.</footer>
  </article>
</main>`, `
body{background:radial-gradient(ellipse at 22% 30%,#1c2b40,#0f1624 75%);color:#eff4ff;font:15px/1.5 system-ui,sans-serif}
main{min-height:100dvh;display:grid;place-items:center;padding:24px;margin-right:490px}
article{width:min(100%,620px,calc((100dvh - 260px)*1.333 + 16px));min-width:min(100%,410px)}
header,section{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{margin-bottom:20px}
.label,.score{font:bold 11px monospace;letter-spacing:1.5px;color:#a5b4ca}
.label{display:flex;align-items:center;gap:9px;color:#71eacd}
.label i{height:7px;width:7px;background:currentColor;box-shadow:0 0 12px currentColor;border-radius:100%}
.label b{color:#60728d}
h1{font:italic 950 clamp(38px,5vw,56px)/1.1 system-ui;letter-spacing:-.06em;margin-top:6px}
em,output{color:#ffc15b}
.score{text-align:right;align-self:end}
output{display:block;font:bold 30px/1.4 monospace;letter-spacing:2px}
.board{padding:7px;border-radius:18px;background:linear-gradient(#526785,#26364f);box-shadow:0 5px 0 #0a1120,0 14px 30px #080f1f66}
canvas{display:block;width:100%;aspect-ratio:4/3;border-radius:12px;cursor:crosshair;touch-action:none}
canvas:focus{outline:none}canvas:focus-visible{outline:2px solid #ffdc9d;outline-offset:4px}
section{margin:23px 0 18px}
button{background:#ffc15b;color:#251907;border:none;border-radius:11px;padding:13px 18px;font-weight:750;box-shadow:0 3px 0 #a76621;display:flex;gap:10px;align-items:center;white-space:nowrap}
button:hover{background:#ffd489}button:active{transform:translateY(2px)}
p,footer{font-size:13px;color:#a5b4ca;margin-top:4px}
kbd{padding:1px 5px;border-radius:4px;background:#25334a;border:1px solid #45566e;font:12px monospace}
footer{border-top:1px solid #344158;padding-top:14px}footer b{color:#71eacd}
@media(max-width:939px){main{margin:0;padding:22px 18px 72px}}
@media(max-width:520px){.label,.score{font-size:10px;letter-spacing:1px}output{font-size:22px}
  body{font-size:14px}p,footer{font-size:12px}button{padding:12px;gap:6px}button svg{display:none}}
`)
