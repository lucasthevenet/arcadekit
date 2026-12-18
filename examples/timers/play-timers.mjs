import { standalone } from "../shared/standalone.mjs"

const star = `<svg viewBox="0 0 100 100" aria-hidden="true">
<path fill="#ffb732" d="M43 12Q50 2 57 12L68 34L92 39Q101 43 94 52L77 69L79 90Q78 100 67 95L50 86L28 96Q18 98 20 86L23 66L5 49Q0 39 10 37L33 33Z"/>
<path fill="#fff093" d="M44 9Q50 1 56 10L68 33L91 37Q100 40 93 48L75 65L78 84Q78 92 68 87L50 78L28 89Q19 92 22 82L25 63L7 46Q1 38 13 36L34 32Z"/>
<path d="M39 47v6M60 47v6M46 56q4 6 8 0" stroke="#5c3a41" stroke-width="4" stroke-linecap="round" fill="none"/>
<path fill="#fff" d="M25 29l3 10 10 3-10 3-3 10-3-10-10-3 10-3z"/></svg>`
const tiles = [..."QWERASDFZXCV"].map(k=>`<button class="tile">${star}<kbd>${k}</kbd></button>`).join("")
await standalone("timers", "Starfall", `
<main><header><h1>${star} Starfall</h1><button id="pause">Pause</button></header>
<section><div class="scores">Caught <b id="score"></b><span>Star <b id="round"></b></span></div>
<div class="line"><div id="meter"></div></div>
<div class="board">${tiles}
<div id="veil"><h2 id="title"></h2><p>Tap a glowing star or press its letter.</p><button id="go">Start</button></div></div>
<footer><button id="sky">✧ Change sky</button><p>Same stars in every sky</p></footer></section>
</main>`, `
body{--sky:#3e2888;display:grid;place-items:center;min-height:100svh;background:radial-gradient(ellipse at 50% 100%,var(--sky),#100e2b 87%);color:#fffaf2;font:600 16px system-ui,sans-serif}
body[data-sky="1"]{--sky:#078082}body[data-sky="2"]{--sky:#bb355f}body[data-sky="3"]{--sky:#234ce3}
main{width:min(94vw,650px);padding:20px 0}header,footer,.scores,h1{display:flex;align-items:center;gap:10px;justify-content:space-between}
h1{font-size:clamp(28px,6vw,45px);font-weight:900;letter-spacing:-2px}
h1 svg{width:1.25em;rotate:-13deg}
section{padding:4%;margin-top:17px;border-radius:24px;background:#100c2f99;border:1px solid #a3adf355}
button{padding:10px 16px;background:#c0c2ff18;border-radius:12px;border:1px solid #c5c2ff54}
button:disabled{opacity:.65}button:hover:enabled{background-color:#c0c2ff44}
.scores span{margin-left:auto}b{color:#ffde78;font-size:20px}
.line{height:6px;border-radius:6px;background:#ffffff24;margin:14px 0 20px}
#meter{height:100%;background:#ffdc71;border-radius:inherit}
.board{position:relative;display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.tile{background:linear-gradient(145deg,#b297ff26,#9895ff10);aspect-ratio:1.2;display:grid;place-items:center;position:relative;padding:0}
.tile svg{position:absolute;width:65%;display:none}
.lit{background:#fcae424a;border-color:#ffcc6a}
.lit svg{display:block;filter:drop-shadow(0 0 12px #ffad2d88)}
kbd{font-weight:800;font-size:18px;color:#c2c4ee}
.lit kbd{position:absolute;left:7%;top:6%;color:white;font-size:13px}
#veil{background:#191139c9;border-radius:14px;position:absolute;inset:0;display:grid;place-items:center;align-content:center;gap:12px;text-align:center}
h2{font-size:clamp(24px,5vw,38px);letter-spacing:-1px}
#go{background:#ffdf84;border:0;border-bottom:4px solid #ef9d42;color:#2d1935;padding:10px 42px;font-weight:800}
#go:hover{background:#fff2b9}
footer{margin-top:20px}p{font-size:14px;color:#ddd8ff}
@media(max-width:480px){.tile{aspect-ratio:.85}button,p{font-size:12px}#sky{padding:8px}.lit kbd{font-size:10px}}
`)
