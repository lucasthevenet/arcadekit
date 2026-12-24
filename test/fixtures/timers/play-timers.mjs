import { standalone } from "../shared/standalone.mjs"

await standalone("timers", "Starfall", `
<div id="game"></div>`, `

body{margin:0}#game{display:contents}
.night{--sky:#3e2888;display:grid;place-items:center;min-height:100svh;background:radial-gradient(ellipse at 50% 100%,var(--sky),#100e2b 87%);color:#fffaf2;font:600 16px system-ui,sans-serif}
.night[data-sky="1"]{--sky:#078082}.night[data-sky="2"]{--sky:#bb355f}.night[data-sky="3"]{--sky:#234ce3}
main{width:min(94vw,650px);padding:20px 0}header,footer,.scores,h1{display:flex;align-items:center;gap:10px;justify-content:space-between}
h1{font-size:clamp(28px,6vw,45px);font-weight:900;letter-spacing:-2px}
section{padding:4%;margin-top:17px;border-radius:24px;background:#100c2f99;border:1px solid #a3adf355}
button{padding:10px 16px;background:#c0c2ff18;border-radius:12px;border:1px solid #c5c2ff54}
button:disabled{opacity:.65}button:hover:enabled{background-color:#c0c2ff44}
.scores span{margin-left:auto}b{color:#ffde78;font-size:20px}
.line{height:6px;border-radius:6px;background:#ffffff24;margin:14px 0 20px}
#meter{height:100%;background:#ffdc71;border-radius:inherit}
.stage{position:relative}
.board{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.tile{background:linear-gradient(145deg,#b297ff26,#9895ff10);aspect-ratio:1.2;display:grid;place-items:center;position:relative;padding:0}
.tile svg{position:absolute;width:65%;display:none}
.lit{background:#fcae424a;border-color:#ffcc6a}
.lit svg{display:block;filter:drop-shadow(0 0 12px #ffad2d88)}
kbd{font-weight:800;font-size:18px;color:#c2c4ee}
.lit kbd{position:absolute;left:7%;top:6%;color:white;font-size:13px}
#veil{background:#191139e0;border-radius:14px;position:absolute;inset:0;display:grid;place-items:center;align-content:center;gap:12px;text-align:center}
h2{font-size:clamp(24px,5vw,38px);letter-spacing:-1px}
#go{background:#ffdf84;border:0;border-bottom:4px solid #ef9d42;color:#2d1935;padding:10px 42px;font-weight:800}
#go:hover{background:#fff2b9}
footer{margin-top:20px}p{font-size:14px;color:#ddd8ff}
@media(max-width:480px){.tile{aspect-ratio:.85}button,p{font-size:12px}#sky{padding:8px}.lit kbd{font-size:10px}}
`)
