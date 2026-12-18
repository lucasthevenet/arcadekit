import { standalone } from "../shared/standalone.mjs"

await standalone("testing", "Echo Pass", `
<main>
  <header>
    <h1><svg viewBox="0 0 82 46" aria-hidden="true" class="wings">
      <path d="M1 8H81L76 16H6ZM9 20H73L68 27H14ZM17 31H65L60 37H22Z" fill="#af4328"/>
      <circle cx="41" cy="23" r="20" fill="#123d48" stroke="#f9f4e7" stroke-width="3"/>
      <path d="M41 10l3.3 8.6 9 .4-7 6 2.3 9L41 29l-7.6 5 2.3-9-7-6 9-.4z" fill="#ffbe42"/>
    </svg>Echo Pass</h1>
    <div class="score">
      <div id="tally" aria-hidden="true"></div>
      <strong><b id="score">0</b>/8 <span>hoops</span></strong>
      <button id="reset" type="button" aria-label="Restart demo" title="Restart demo (R)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/></svg>
      </button>
    </div>
  </header>
  <section>
    <div id="stage">
      <canvas tabindex="0" aria-label="Fly the yellow plane through the striped hoops. Hold Space to climb and release to dive."></canvas>
      <div id="status">Autopilot</div>
      <div id="finish" hidden><h2 id="result"></h2>Hold to fly again</div>
    </div>
    <div class="controls">
      <button id="fly"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13l8-8 8 8M4 20l8-8 8 8"/></svg>Hold to climb</button>
      <p>Hold Space or tap to fly.<br>Release to dive.</p>
      <div class="signal"><span class="pilot">Pilot</span><span class="echo">Echo</span>
        <output id="lag">0 ms</output>
        <select id="link" aria-label="Simulated connection">
          <option value="clear">Clear</option><option value="valley" selected>Valley</option><option value="storm">Storm</option>
        </select>
      </div>
    </div>
  </section>
  <aside>
    <div class="report">
      <h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8m-6 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 14h10"/></svg>Flight checks</h2>
      <p id="summary" role="status">Test 64 input sequences, checkpoint restores and cleanup.</p>
    </div>
    <div class="checks">
      <label><input id="tight" type="checkbox"> Lower speed limit</label>
      <button id="check">Run checks</button>
    </div>
  </aside>
</main>`, `
:root{--ink:#103743;--paper:#f9f4e7;--gold:#ffc24b;--rust:#ad4128;--muted:#466267}
body{min-height:100dvh;display:grid;place-items:center;padding:24px 18px;color:var(--ink);
background:radial-gradient(#77633f14 .8px,transparent .9px) 0 0/6px 6px,var(--paper);
font:15px system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1080px,calc(100vw - 44px),max(805px,calc(2.7 * (100dvh - 307px))))}
header,.score,button,h1,h2,.controls,.signal,aside,label,.checks,#tally{display:flex;align-items:center}
header,aside{justify-content:space-between;gap:18px}header{margin-bottom:18px}
h1{gap:14px;font:italic 1000 clamp(38px,4.2vw,58px)/1 system-ui,sans-serif;letter-spacing:-3px;text-transform:uppercase}
.wings{width:1.65em;height:1em;flex:none}svg:not(.wings){width:21px;height:21px;stroke:currentColor;
  fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-width:2.4}
button,select{font:750 15px system-ui,sans-serif;border:0;border-radius:10px;min-height:44px;justify-content:center;
gap:9px;padding:0 20px;transition:filter .12s}
button:active,#fly[aria-pressed=true]{transform:translateY(2px)}button:hover,select:hover{filter:brightness(1.08)}
button:disabled{opacity:.7}button:focus-visible,select:focus-visible,input:focus-visible{outline:3px solid #d36a34;outline-offset:3px}
.score{gap:18px}#tally{gap:6px}i{height:15px;width:11px;border:2px solid #9aad9d;border-radius:50%;transform:rotate(17deg)}
i.hit{background:var(--gold);border-color:#ab580f}i.miss{background:#cfcbbe;border-color:#cfcbbe}
strong{font-weight:800;font-size:20px;white-space:nowrap}strong span{font-size:14px;color:var(--muted)}
#reset{background:transparent;width:44px;border-radius:50%;border:1px solid #143a4844;padding:0}
#reset:hover{background:white}section{background:var(--ink);overflow:hidden;border-radius:19px;box-shadow:0 12px 26px #293e421c}
#stage{position:relative;background:#6bc2c6;overflow:hidden}
canvas{width:100%;display:block;aspect-ratio:2.72;cursor:pointer}canvas:focus-visible{outline:3px solid #ffbf4d;outline-offset:-4px}
canvas,#fly{touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
#status{position:absolute;top:16px;left:18px;padding:7px 13px;border-radius:22px;background:#123946df;color:#fefae8;
pointer-events:none;font-weight:750;font-size:12px;letter-spacing:1.3px;text-transform:uppercase}
#status:before,.signal span:before{display:inline-block;content:"";width:9px;height:9px;border-radius:50%;background:var(--gold);margin-right:8px}
#status[data-mode=pilot]:before{background:#73efaf}
#finish{position:absolute;inset:0;pointer-events:none;display:grid;place-content:center;text-align:center;
background:#052c3bbb;color:white;font-size:17px;font-weight:600}
#finish h2{display:block;color:var(--gold);font-size:36px;font-style:italic;margin-bottom:6px}
.controls{color:white;padding:16px 21px;gap:16px}#fly{background:var(--gold);box-shadow:0 3px #d08725;color:#182f3b}
#fly[aria-pressed=true]{box-shadow:none}.controls p{color:#d7eaed;font-size:13px;line-height:1.45}
.signal{margin-left:auto;font-weight:660;gap:16px;font-size:14px}
.signal .echo:before{background:#6ed8ff}output{font:650 13px ui-monospace,monospace;color:#86e2ff;
  min-width:60px;margin-left:-8px}select{background:#1d4a57;color:inherit;border:1px solid #b8d6e254;
  padding:0 12px;min-height:40px;cursor:pointer}
aside{padding:24px 5px 0;border-top:1px solid #274e5533;margin-top:25px}
h2{gap:8px;font-size:20px;letter-spacing:-.6px}aside p{margin-top:5px;color:var(--muted);font-size:14px;line-height:1.4}
aside[data-result=passed] p{color:#136253}aside[data-result=found] p{color:var(--rust)}
label{font-size:14px;gap:8px;font-weight:620;cursor:pointer}
input{width:17px;height:17px;margin:0;accent-color:var(--rust)}.checks{gap:22px;flex:none}#check{color:var(--paper);background:var(--ink)}
@media(max-width:850px){
  body{padding:18px 12px}main{width:100%;min-width:0}header{margin:0 2px 14px}h1{gap:8px;letter-spacing:-2px}
  #tally{display:none}canvas{aspect-ratio:2}.controls{padding:14px;gap:12px}.signal{gap:12px}
  .checks{gap:14px}aside{margin-top:20px;padding:17px 2px 0}.score{gap:14px}
  .controls p{display:none}button{padding:0 15px}
}
@media(max-width:650px){
  main{max-width:100%}body{align-items:start}h1{font-size:clamp(23px,6.8vw,36px);letter-spacing:-1.25px}
  .score{gap:10px}strong{font-size:17px}strong span{display:none}#reset{width:36px;min-height:36px}
  canvas{aspect-ratio:1.26}#status{font-size:10px;top:10px;left:10px}
  .controls{flex-wrap:wrap;gap:12px}.controls p{display:block;font-size:12px}
  .signal{width:100%;font-size:13px}.signal select{margin-left:auto;min-height:35px;font-size:13px}
  #fly{font-size:14px;padding:0 12px;gap:5px}
  aside{display:block}.checks{justify-content:space-between;margin-top:13px}aside p{min-height:40px}
  #check{font-size:14px}label{font-size:13px}output{font-size:12px}
}
@media(max-width:360px){.controls p{display:none}.controls{justify-content:center}.signal{gap:7px}.signal select{padding:0 6px}.checks{gap:9px}#check{padding:0 9px}}
`)
