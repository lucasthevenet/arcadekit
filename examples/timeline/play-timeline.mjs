import { standalone } from "../shared/standalone.mjs"
await standalone("timeline","Moonrise Crossing",`<main>
<header><h1>Moonrise Crossing</h1><output id="cue" aria-live="polite">Departure</output></header>
<canvas width="1800" height="880" aria-label="A sailboat crossing a mountain lake at moonrise"></canvas>
<div><input aria-label="Timeline" id="seek" type="range" min="0" value="0"><output id="time"></output></div>
<footer><button id="toggle">Pause</button><button id="reset">Replay</button><button id="skip">Skip to harbor</button></footer>
</main>`,`
body{min-height:100svh;background:#0c1625;color:#faf2db;font:600 16px system-ui,sans-serif;display:grid;place-items:center}
main{width:min(94vw,950px);padding:26px 0}header,div,footer{display:flex;gap:14px;align-items:center;justify-content:space-between}
h1{font:italic bold clamp(27px,4.8vw,45px) Georgia;letter-spacing:-.05em}header,footer{flex-wrap:wrap}
#cue{color:#ffc27c}canvas{width:100%;display:block;border-radius:20px;margin:22px 0}
input{flex:1;min-width:0;accent-color:#ffbe70;cursor:pointer}#time{font:15px monospace;color:#b7d4ea}
footer{justify-content:flex-start;margin-top:18px}button{padding:12px 20px;border:1px solid #536582;background:#192840;border-radius:13px}
button:hover:enabled{border-color:#ffbe70}#toggle{background:#ffbe70;color:#0c1625;min-width:110px}
#skip{margin-left:auto}button:disabled{opacity:.5}
@media(max-width:500px){button{font-size:14px;padding:11px 10px}#toggle{min-width:76px}footer{gap:6px}header{gap:6px}}
`)
