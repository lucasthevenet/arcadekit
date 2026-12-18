import { standalone } from "../shared/standalone.mjs"
import { sheet } from "./animation.ts"

function bird(i) {
  const [x,y] = sheet.frame(i)
  const lift = [0,4,0,-6,36,78,100,4][i]
  const angle = [25,18,25,68,-33,85,7,30][i]
  return `<g transform="translate(${x+75} ${y+170-lift})" stroke="#192e43" stroke-width="3" stroke-linejoin="round">
  <path fill="#f88c32" d="M-18 32h10l5 11q16 2 12 10h-32ZM11 32h10l5 11q18 1 10 10H8Z"/>
  <path fill="#253e54" d="M-30-12Q-31-55 3-55Q44-56 39-14Q50 44 6 44Q-31 47-36 26L-52 19L-31 10Z"/>
  <path fill="#fffbea" d="M-8-14C-20-37 11-55 26-32Q38-20 39 3Q48 39 8 44Q-21 41-14 16Z"/>
  <path fill="#ff8538" d="M28-27Q54-28 64-5L29-3Z"/><path stroke="#ffcf48" stroke-width="6" d="M38-24L39-6"/>
  ${i===2?'<path fill="none" d="M3-21q6 6 12 0"/>':'<circle cx="11" cy="-21" r="5"/><circle stroke="none" fill="white" cx="13" cy="-23" r="2"/>'}
  <ellipse fill="#fc9472" stroke="none" cx="11" cy="-9" rx="8" ry="4"/>
  <path fill="#ed5643" d="M-28-7Q4 1 38-7L40 4Q6 12-29 3L-54 10L-59-1Z"/>
  <path fill="#365874" d="M-10 3Q-32-8-64 9Q-41 28-11 20Q5 14-10 3Z" transform="rotate(${angle} -10 9)"/>
  </g>`
}
const atlas = Array.from({length:8},(_,i)=>bird(i)).join("")
const body = `<main>
<header><h1>Puffin Post</h1><b id="info"></b></header>
<svg viewBox="0 0 760 400" id="stage" role="img" aria-label="A puffin on a rocky ledge below the mail route">
<defs><g id="atlas">${atlas}</g>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#86d9e5"/><stop offset="1" stop-color="#fff0c4"/></linearGradient>
</defs>
<rect width="760" height="400" fill="url(#sky)"/>
<circle cx="115" cy="101" r="60" fill="#fff5b5"/>
<path fill="#fff8e3" d="M0 133h38q33-44 52-14 44-18 61 14h60l38 10H0ZM421 63h92q28-32 49-16 38-56 83 12h90l25 13H418Z"/>
<path fill="#679da1" d="M0 208L22 192L94 215L197 165L239 217L294 243L576 218L670 190L760 204V304H0Z"/>
<path fill="#fff5dd" stroke="#365976" stroke-width="3" d="M118 225L129 133H155L165 225Z"/>
<path fill="#d95044" d="M123 182H160L163 203H121ZM110 139H174V129H110ZM123 106L142 88L161 106ZM127 146H155L158 166H125Z"/>
<path fill="#ffdda1" stroke="#365976" stroke-width="4" d="M128 127V107H157V127Z"/>
<path fill="#3093ae" d="M0 234H760V400H0Z"/>
<path fill="#177091" d="M0 318Q46 287 90 319T190 319T290 319T390 319T490 319T590 319T690 319T790 319V400H0Z"/>
${Array.from({length:36},(_,i)=>`<path d="M${(i*53)%760} ${250+(i*41)%140}h${15+i%5*8}" stroke="#b2eee2" stroke-linecap="round" stroke-width="3"/>`).join("")}
<path fill="#496070" stroke="#26475e" stroke-width="6" d="M143 425L209 362L284 358L309 315H423L503 393L651 439Z"/>
<path fill="#72965d" d="M269 350L301 307Q368 289 426 307L464 349L405 322L351 335L312 321Z"/>
<rect id="zone" x="415" y="76" width="150" height="84" rx="28" stroke-dasharray="9 6" stroke="#276076" stroke-width="4" fill="#fffce854"/>
<g id="mail" stroke="#774334" stroke-width="3"><rect x="-30" y="-20" width="60" height="40" fill="#fffbef" rx="4"/>
<path d="M-28-17L0 5L28-17" fill="none"/><circle r="7" fill="#ea5539"/></g>
${Array.from({length:3},()=>'<svg class="pose" x="290" y="82" width="160" height="240" overflow="hidden"><use href="#atlas"/></svg>').join("")}
<text id="bonus" x="360" y="50" font-size="32" font-weight="900" fill="#184b51">+1</text>
</svg>
<footer><p>Flap when a letter enters the striped zone.<br><small>Tap the scene or press Space.</small></p><button id="go">Start</button></footer></main>`
await standalone("animation", "Puffin Post", body, `
body{background:#fcf3d8;color:#143e52;font:650 17px system-ui,sans-serif;min-height:100svh;display:grid;place-items:center}
main{width:min(94vw,920px);padding:22px 0}header,footer{display:flex;justify-content:space-between;align-items:center;gap:14px}
h1{font:bold italic clamp(27px,6vw,54px) Georgia;letter-spacing:-.05em}
b{background:#eddfbb;border-radius:24px;padding:10px 18px}
#stage{display:block;width:100%;border-radius:26px;border:4px solid #143e52;margin:22px 0;cursor:pointer}
#zone.ready{fill:#fff58899;stroke:#8f520f}
footer{padding:0 6px}small{font-weight:500}
button{color:white;background:#bd3e2c;border:none;border-radius:15px;box-shadow:0 4px #792719;padding:15px 44px;font-size:21px}
button:hover{background:#a33322}
@media(max-width:570px){b{padding:7px 10px}body{font-size:13px}button{padding:13px 20px;font-size:16px}footer{flex-wrap:wrap}}
`)
