import { standalone } from "../shared/standalone.mjs"

await standalone("replication", "Lantern Reef", `
<main>
<header>
  <h1><svg viewBox="0 0 48 48" aria-hidden="true" class="mark">
    <circle cx="24" cy="24" r="21"/><circle cx="24" cy="24" r="15" opacity=".5"/>
    <path d="M24 0v7m0 34v7M0 24h7m34 0h7"/>
    <path d="M12 36l8-16 16-8-8 16z" fill="currentColor"/><circle cx="24" cy="24" r="3" fill="#072531"/>
  </svg>Lantern Reef</h1>
  <div class="session"><span id="status" role="status">Connecting</span><button id="switch" disabled>Spectate</button></div>
</header>
<section>
  <div class="strip">
    <div id="mission"><canvas id="specimen" width="80" height="80" aria-hidden="true"></canvas>
      <div><small id="label">Your target</small><strong id="target">Scanning…</strong></div>
      <div class="steps" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
      <b id="progress"></b>
    </div>
    <div class="score" aria-label="Completed sets">
      <span>Amber <b id="amber">0</b></span><span>Aqua <b id="aqua">0</b></span>
    </div>
  </div>
  <canvas id="sea" role="img" aria-label="Submarine survey. Steer with arrow keys or tap a specimen inside the sonar ring."></canvas>
  <div class="guide">
    <span id="help">Tap to steer or use WASD and arrows. Find five targets for a point.</span>
    <label><input type="checkbox" id="smooth" checked><span></span>Interpolate</label>
  </div>
</section>
<footer>
  <span id="link">In memory</span><span><b id="visible">0</b> visible</span>
  <span><b id="full">0</b> full</span><span><b id="delta">0</b> deltas</span>
  <span class="bytes"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M1 11h5l3-8 3 14 3-8 2 2h2"/></svg><b id="bytes">0</b> B</span>
</footer>
</main>`, `
:root{color-scheme:dark;--ink:#071921;--foam:#edfaf6;--muted:#a2bfc4;--mint:#72ecce;--gold:#ffcd6a;--hair:#9cd6df32}
body{background:radial-gradient(ellipse at top,#0f333e 0%,var(--ink) 75%);min-height:100dvh;color:var(--foam);
font:15px system-ui,sans-serif;font-variant-numeric:tabular-nums;display:grid;place-items:center;padding:20px}
main{width:min(1030px,calc(100vw - 48px),max(720px,calc((100dvh - 266px) * 2)))}
header,.session,.guide,.strip,.score,.score span,#mission,label,h1,footer,footer span{display:flex;align-items:center}
header,.strip,.guide{justify-content:space-between}header{margin-bottom:18px;gap:10px}
h1{gap:15px;font:bold italic clamp(36px,4.4vw,52px)/1 Georgia,serif;color:#fff4da;letter-spacing:-2.2px}
svg{stroke:currentColor;fill:none;stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.mark{color:var(--gold);height:1em;width:1em;stroke-width:1.7}
.session{gap:20px;font-weight:600}#status{color:var(--mint)}body[data-role=amber] #status{color:var(--gold)}
#status:before,.score span:before{content:"";display:inline-block;background:currentColor;width:9px;height:9px;border-radius:50%;margin-right:9px}
#status:before{box-shadow:0 0 12px currentColor}
button{padding:9px 18px;border-radius:22px;border:1px solid #8bc6cd80;background:#153842}
button:hover{background:#235260}button:disabled{opacity:.5}
section{background:#0d2a34;box-shadow:0 20px 55px #01090c4a,inset 0 0 0 1px var(--hair);border-radius:22px;overflow:hidden}
.strip{padding:11px 24px 11px 19px;min-height:68px;gap:8px}#mission{gap:12px}
#specimen{width:44px;height:44px;background:#051e2b;border:1px solid var(--hair);border-radius:13px}
#mission>div:first-of-type{min-width:82px}
small{display:block;color:var(--muted);text-transform:uppercase;letter-spacing:1.4px;font-size:10px;font-weight:650}
strong{font-size:19px;line-height:1.25}
.steps{display:flex;gap:5px;margin-left:8px}.steps i{width:16px;height:8px;border-radius:5px;background:#33535f}
.steps i.lit{background:var(--mint)}#progress{color:var(--muted);font-size:13px}
.score{gap:22px;font-weight:650}.score span{color:var(--gold)}.score span+span{color:#68e4ed}.score b{color:var(--foam);font-size:23px;margin-left:10px}
#sea{display:block;width:100%;aspect-ratio:2;touch-action:none;background:#074653;cursor:crosshair}
body[data-role=spectator] #sea{cursor:default;touch-action:auto}
body[data-role=spectator] :is(.steps,#progress,#specimen){display:none}
.guide{gap:20px;font-size:14px;color:#c1d9dc;padding:15px 24px}
label{gap:9px;cursor:pointer;font-weight:600;color:var(--foam);position:relative}
input{position:absolute;opacity:0}label span{width:33px;background:#426674;padding:3px;border-radius:24px}
label span:before{display:block;content:"";width:13px;height:13px;border-radius:50%;background:white}
input:focus-visible+span{outline:2px solid white;outline-offset:4px}
input:checked+span{background:var(--mint)}input:checked+span:before{transform:translateX(14px);background:#123541}
footer{gap:24px;padding:16px 4px 0;color:var(--muted);font:13px ui-monospace,monospace}
footer span{gap:6px}footer b{color:var(--foam)}#link{color:var(--mint);margin-right:auto}.bytes svg{width:18px;color:var(--mint)}
.bytes{min-width:84px;justify-content:end}
@media(max-width:710px){
body{padding:12px;align-items:start}main{width:100%;min-width:0;padding-top:6px}
header{margin-bottom:15px}h1{font-size:clamp(27px,6.9vw,40px);gap:8px;letter-spacing:-1px}
.session{gap:10px;font-size:13px}button{padding:7px 12px}#status:before,.score span:before{margin-right:5px;width:7px;height:7px}
.strip,.guide{padding:12px;gap:10px;font-size:13px}.score{gap:14px}.score b{margin-left:6px;font-size:17px}
#mission{gap:7px}#mission>div:first-of-type{min-width:65px}small{font-size:9px;letter-spacing:.9px}
strong{font-size:16px}.steps{display:none}#specimen{width:38px;height:38px}
body:not([data-role=spectator]) #sea{aspect-ratio:1.08}
footer{gap:12px;font-size:11px;justify-content:space-between;flex-wrap:wrap}footer span{gap:3px}
.bytes{min-width:0}.bytes svg{display:none}#link{margin:0}
}
@media(max-width:520px){header{flex-wrap:wrap}.session{width:100%;justify-content:space-between}
h1{font-size:36px}.score{display:grid;gap:3px;justify-items:end}.guide{font-size:12px}#help{max-width:225px}}
`)
