import { standalone } from "../shared/standalone.mjs"

await standalone("sprites", "Cloud Cart", `<main>
<header><h1>Cloud Cart</h1><output></output></header>
<canvas width="320" height="160" aria-label="A cat riding a cart on two tracks at sunset"></canvas>
<nav><button id="play">Start ride</button><button id="hop">Switch rail ↑↓</button></nav>
<p>Catch all 20 stars. Tap the sky or use the arrow keys to change tracks.</p></main>`, `
body{background:#2c1b39;color:#fff2d9;font:16px system-ui}
main{width:min(95%,960px);margin:6vh auto}
header,nav{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font:900 clamp(34px,6vw,56px) system-ui;letter-spacing:-2px;color:#ffcf89}
output{font:bold 15px monospace}
canvas{display:block;width:100%;image-rendering:pixelated;margin:18px auto;cursor:pointer}
nav{justify-content:center}button{background:#ffcf89;border:none;color:#452449;padding:12px 18px;border-radius:5px;font-weight:bold;box-shadow:0 4px #b46484}
button:hover{background:white}p{text-align:center;margin-top:24px;color:#eccfe6}`)
