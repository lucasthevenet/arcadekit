import { standalone } from "../shared/standalone.mjs"

await standalone("camera", "Twin Trails", `<main>
<header><h1>Twin Trails</h1><output>Red rover</output></header>
<canvas width="960" height="480" aria-label="Park with two rovers and a shared map"></canvas>
<nav><button id="mode">Solo view</button><button id="shake">Shake camera</button>
<label>Zoom <input type="range" min="0.6" max="2" step="0.1" value="1"></label></nav>
<p>Tap a trail to drive. Tap the map to send the selected rover farther away.</p>
</main>`, `
body{background:#142f2d;color:#f1f4d8;font:16px system-ui}
main{width:min(95%,960px);margin:6vh auto}
header,nav,label{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
h1{font:italic bold clamp(31px,5vw,54px) Georgia;letter-spacing:-2px}
output{font:bold 14px monospace}
canvas{display:block;width:100%;border-radius:16px;margin:20px auto;cursor:crosshair;touch-action:none}
button{background:#f4e89e;border:0;color:#142f2d;padding:12px 18px;border-radius:25px;font-weight:bold}
button:hover{background:white}label{margin-left:auto}input{accent-color:#f4e89e}p{margin-top:20px;color:#b9d0b6}
@media(max-width:550px){label{margin:6px auto}nav{justify-content:center}main{margin:3vh auto}button{padding:11px}}`)
