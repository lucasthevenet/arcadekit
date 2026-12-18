import { standalone } from "../shared/standalone.mjs"

await standalone("server", "Rally Bay", `<main>
<header>
  <h1><svg viewBox="0 0 68 50" aria-hidden="true"><path d="M1 17h20M6 26h11M10 35h9" stroke="currentColor" stroke-width="5"/>
    <circle cx="43" cy="25" r="22" fill="#d6ec54" stroke="currentColor" stroke-width="4"/>
    <path d="M21 24Q39 27 41 4M65 26Q47 23 45 46" stroke="currentColor" stroke-width="4" fill="none"/></svg>Rally Bay</h1>
  <span id="link">Connecting</span>
</header>
<section aria-label="Score">
  <span id="left">Coral</span><b id="coral">0</b><i></i><b id="blue">0</b><span id="right">Blue</span>
</section>
<div class="field">
  <canvas width="1840" height="980" aria-label="A paddle court on the bay. Coral plays on the left, blue on the right."></canvas>
  <strong role="status" hidden></strong>
</div>
<div class="info"><span id="goal">First to 5</span><output></output></div>
<nav aria-label="Game controls">
  <button id="up" aria-label="Move up"><svg viewBox="0 0 24 24"><path d="M5 11l7-7 7 7M12 5v15"/></svg></button>
  <button id="start" disabled>Serve</button>
  <button id="down" aria-label="Move down"><svg viewBox="0 0 24 24"><path d="M5 13l7 7 7-7M12 19V4"/></svg></button>
</nav>
<p>Drag on the court or use the arrow keys to move. <span id="tip">Press Space to serve.</span></p>
</main>`, `
body{background:#faf6e9;color:#133e39;font:16px/1.45 system-ui,sans-serif}
main{width:min(94%,880px,105vh);margin:clamp(16px,4vh,44px) auto 18px}
header,h1,section,nav,button,.info,#link{display:flex;align-items:center}
header,.info{justify-content:space-between}
header{margin:0 2px clamp(12px,2vh,26px)}
h1{font:italic 1000 clamp(31px,6vw,54px)/1 Arial,sans-serif;letter-spacing:-.06em;gap:.14em}
h1 svg{width:1.32em}
#link{border:1px solid #abc4ad;border-radius:99px;gap:8px;padding:6px 13px;background:#fffdf6;font-weight:650;font-size:14px}
#link:before{content:"";width:9px;height:9px;border-radius:50%;background:#efa241}
#link[data-ready=true]:before{background:#14a273}
section{justify-content:center;gap:clamp(11px,2vw,24px);font-weight:700;line-height:1;margin-bottom:14px}
section span{width:38%;display:flex;align-items:center;gap:9px}
section span:before{content:"";width:11px;height:19px;border-radius:3px;background:#ff6040}
#left{flex-direction:row-reverse}#right:before{background:#377af3}
b{font:900 clamp(30px,5vw,46px)/1 Arial,sans-serif;min-width:1.2em;text-align:center;font-variant-numeric:tabular-nums}
i{width:2px;height:24px;background:#c6cebd;transform:rotate(15deg)}
.field{position:relative}
canvas{display:block;width:100%;border-radius:20px;touch-action:none;cursor:crosshair}
strong{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:#133e39;color:#fffdf6;padding:12px 22px;border-radius:12px;white-space:nowrap}
.info{font:700 14px/1.3 ui-monospace,monospace;margin:12px 5px 0;color:#416960}
nav{justify-content:center;gap:12px;margin:16px auto}
button{touch-action:none;user-select:none;justify-content:center;height:50px;width:64px;border:2px solid #133e39;border-radius:15px;background:#fffdf6;box-shadow:0 3px #133e39}
button svg{height:26px;fill:none;stroke:currentColor;stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}
button:hover{filter:brightness(1.04)}button:active:enabled{box-shadow:none;transform:translateY(3px)}
#start{font-weight:800;background:#d6ec54;width:min(42%,184px)}
#start:disabled{background:#e1e9d8;box-shadow:none}
p{text-align:center;color:#41645e;font-size:15px}
@media(max-width:520px){#link{font-size:12px;padding:5px 9px}section{font-size:13px;gap:7px}section span{gap:5px}.info,p{font-size:13px}canvas{border-radius:12px}nav{margin:24px auto 18px}#tip{display:block}}
`)
