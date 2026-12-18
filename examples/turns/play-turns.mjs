import { standalone } from "../shared/standalone.mjs"
import { fruit } from "./turns.ts"

const paths = [
  ["#fc6651", "#cc3331", "M90 54C54 33 19 56 28 104Q40 162 74 153Q90 148 106 153C138 161 161 99 151 72Q137 36 90 54Z"],
  ["#c6d956", "#7fa63c", "M90 35C59 35 70 66 45 90C8 136 55 161 90 157C138 161 167 127 136 90C111 63 121 35 90 35Z"],
  ["#aa86ea", "#7148af", "M90 46C55 36 26 67 33 108C40 145 72 161 100 153C164 143 164 48 117 44Q104 41 90 46Z"]
]
function art(i) {
  const [base, shadow, shape] = paths[i]
  return `<svg viewBox="0 0 180 180" aria-hidden="true">
    <defs><clipPath id="shape${i}"><path d="${shape}"/></clipPath></defs>
    <ellipse cx="90" cy="155" rx="51" ry="8" fill="#502610" opacity=".16"/>
    <g stroke="#392d28" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path fill="${base}" d="${shape}"/>
      <path fill="${shadow}" stroke="none" clip-path="url(#shape${i})" d="M134 40C148 136 63 158 14 104V170H170V40"/>
      <path fill="none" d="${shape}"/>
      <path fill="none" stroke-width="6" d="M90 ${i===1?42:59}Q93 29 79 17"/>
      <path fill="#498c52" d="M90 38Q98 7 136 15Q124 46 90 38Z"/>
      <path fill="none" stroke="#fffce8" stroke-width="8" opacity=".65" d="${i===1?"M86 51L81 65":"M51 82 Q54 68 67 66"}"/>
      <ellipse fill="#392d28" cx="67" cy="106" rx="2" ry="5"/>
      <ellipse fill="#392d28" cx="112" cy="106" rx="2" ry="5"/>
      <path fill="none" d="M83 111Q90 120 97 111"/>
    </g>
    <path fill="#fff" d="M139 30l4 10 10 4-10 4-4 11-4-11-10-4 10-4z"/>
  </svg>`
}
function player(id) {
  const fox = id === "Fox"
  return `<div class="player"><svg viewBox="0 0 80 80" aria-hidden="true">
  <g stroke="#412c20" stroke-width="3.2" stroke-linejoin="round" fill="${fox?"#fa9350":"#fff7de"}">
    <path d="${fox?"M13 32L9 8L30 20Q40 17 50 20L71 8L67 32Q73 41 74 54Q40 91 6 54Q7 41 13 32Z":"M20 30C-7 -5 26 -10 33 23H47C54 -10 87 -5 60 30C92 85 -12 85 20 30Z"}"/>
    <path fill="${fox?"#fff1ce":"#fea496"}" stroke="none" d="${fox?"M9 53Q19 40 40 57Q61 40 71 53Q40 87 9 53":"M25 24Q11 1 22 11L29 24M55 24Q69 1 58 11L51 24"}"/>
    <path d="M36 51h8l-4 4zM26 40v5M54 40v5" stroke-width="4" stroke-linecap="round" fill="#412c20"/>
  </g></svg>
  <div><strong>${fox?"You · Fox":"Hare"}</strong><span id="${id}Guess"></span></div><b id="${id}"></b></div>`
}
const body = `<main><header><h1>Orchard <em>Draft</em></h1><button id="reset">↻ Restart</button></header>
<section><div class="scores">${player("Fox")}${player("Hare")}</div>
<div role="status"><p class="stage"><span id="round"></span> · <span id="phase"></span></p>
<h2 id="prompt"></h2><p id="hint"></p></div>
<div class="cards">${fruit.map((f,i)=>`<button class="card" id="${f}"><b id="${f}Price"></b>${art(i)}
<strong>${f}</strong><span id="${f}Note"></span></button>`).join("")}</div>
<footer><button id="next"></button><p id="keys">Tap a fruit or press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd></p></footer>
</section></main>`
await standalone("turns", "Orchard Draft", body, `
body{background:radial-gradient(#42816a 1px,transparent 1.5px) 0 0/18px 18px,#286654;color:#372a24;
min-height:100svh;font:550 16px system-ui,sans-serif;display:grid;place-items:center}
main{width:min(94vw,880px);padding:20px 0 26px}
header,.scores,.player,.stage,footer{display:flex;align-items:center;justify-content:space-between}
header{margin:0 5px 20px;color:#fffae6}
h1,h2,.card strong,.player b{font-family:Georgia,serif;font-weight:900;letter-spacing:-.045em}
h1{font-size:clamp(27px,7vw,54px);text-shadow:0 4px #154f42}
em{color:#ffcd74}
button{background:none;border:0;padding:0}
#reset,#next{border-radius:25px;font-weight:bold;padding:10px 18px}
#reset{border:1px solid #9fc7af;background:#195849}
#next{background:#246653;color:white;padding:12px 38px}
#next:hover,#reset:hover{background:#153f37}
section{background:#fff7de;border-radius:30px;border:3px solid;box-shadow:0 7px #30291ec2;padding:4% 5% 2%;text-align:center}
.scores{gap:3%;margin-bottom:24px}
.player{width:49%;border-radius:20px;background:#ffe3ae;padding:8px 20px 8px 10px;text-align:left;gap:10px}
.player+div{background:#e7e3f7}
.player svg{width:20%;max-width:72px}
.player div{flex:1}
.player strong{font-size:19px}
.player span{display:block;font-size:14px;font-weight:500}
.player b{font-size:40px}
.stage{justify-content:center;gap:8px;color:#286654;text-transform:uppercase;letter-spacing:1.6px;font-size:13px;font-weight:850}
h2{font-size:clamp(22px,4.4vw,40px);margin:7px auto}
#hint,#keys{color:#6a5745}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:3%;margin:28px 0 14px}
.card{background:#ffe2b4;position:relative;border:2px solid #513725;border-radius:21px;box-shadow:0 5px #513725;padding:4% 3% 8%}
.card:nth-child(2){background:#e2efbe}
.card:nth-child(3){background:#e6ddfb}
.card:enabled:hover{translate:0 -5px;box-shadow:0 10px #513725}
.card svg{display:block;width:83%;margin:auto}
.card b{position:absolute;top:6%;left:6%;padding:4px 9px;background:#fffbe4;border-radius:25px;border:1.5px solid #513725}
.card strong{font-size:clamp(20px,4vw,30px);display:block}
.card span{display:inline-block;background:#fff9e6b0;padding:3px 15px;border-radius:20px;font-size:14px;margin-top:6px}
.taken{opacity:.65;box-shadow:none;translate:0 5px}
footer{justify-content:center;min-height:66px}
kbd{background:#fffdf4;border:1px solid #a6967d;border-radius:5px;padding:2px 6px;font-weight:800}
@media(max-width:610px){
  main{width:96vw}section{padding:4% 3% 2%;border-radius:20px}header{margin-bottom:14px}
  #reset{font-size:13px;padding:8px 10px}.player{display:grid;grid-template-columns:1fr auto;gap:3px;padding:7px 9px;border-radius:14px}
  .player svg{width:45px}.player b{font-size:30px;grid-area:1/2}.player div{grid-column:1/-1}
  .player strong{font-size:15px}.player span{font-size:11px}.stage{font-size:11px}
  .scores{margin-bottom:18px}#hint,#keys{font-size:13px;text-wrap:balance}
  .cards{gap:2%;margin:18px 0 9px}.card{border-radius:14px;padding:0 0 10px}
  .card b{font-size:12px;padding:2px 6px;display:inline-block;position:static;margin:8px auto 0}
  .card svg{width:100%}.card span{padding:3px 5px;font-size:11px}
}
`)
