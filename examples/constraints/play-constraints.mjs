import { standalone } from "../shared/standalone.mjs"
import { platforms } from "./constraints.ts"

const world = `<svg viewBox="0 0 1000 480" aria-label="A little hiker on a mountain trail with two steps and a brass bell" role="img">
<defs>
 <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#6669b1"/><stop offset=".57" stop-color="#f79b91"/><stop offset="1" stop-color="#ffda8a"/></linearGradient>
 <linearGradient id="gold"><stop stop-color="#c85c24"/><stop offset=".4" stop-color="#ffbf39"/><stop offset=".6" stop-color="#ffeb88"/><stop offset="1" stop-color="#f79527"/></linearGradient>
 <path id="fir" d="M0 0l-18 42h9l-19 34h12l-22 42h32v30H6v-30h32L16 76h12L9 42h9Z"/>
</defs>
<path fill="url(#sky)" d="M0 0H1000V480H0Z"/>
<circle cx="314" cy="163" r="89" fill="#ffdd9780"/><circle cx="314" cy="163" r="76" fill="#fff1ba"/>
<path fill="#ffeacf" opacity=".65" d="M0 129h65q28-42 58 0h90l20 7H0M395 180h124q35-54 73 0h100l34 7H373Z"/>
<path fill="#9f7295" d="M0 240L121 137L210 235L294 193L374 245L531 93L689 226L790 200L937 118L1000 216V430H0Z"/>
<path fill="#ffd6bc" d="M466 156l65-63 84 71-52-25 2 20-37-24-32 28 3-21ZM72 179l49-42 36 39-41-15-9 13-10-7Z"/>
<path fill="#645885" d="M0 221Q188 380 417 231L491 184Q743 360 1000 203V470H0Z"/>
<path fill="#3c4569" d="M0 257Q195 282 406 380Q620 245 885 267L1000 213V465H0Z"/>
${Array.from({length:24},(_,i)=>`<use href="#fir" fill="${i%2?"#343e60":"#273957"}" transform="translate(${i*44} ${238+i*9%91}) scale(${.52+i*13%70/100})"/>`).join("")}
<g stroke="#381e35" stroke-width="5" stroke-linejoin="round">
<path fill="#803c3e" d="M699 67h25v310h-25Z"/><path stroke="#cc6c48" d="M705 86v282"/>
<path fill="#a85041" d="M711 149l69-71-24-6-45 52Z"/>
<path fill="#cb6446" d="M658 54Q751 66 858 54L846 84H670Z"/>
<path fill="#f4b054" d="M647 44Q750 57 868 44L861 60Q755 74 654 60Z"/>
<g id="bell">
  <path stroke-width="9" d="M800 90V270"/><path stroke="#dc9656" stroke-width="4" d="M800 90V270"/>
  <circle fill="#ffdb71" cx="800" cy="251" r="11"/><circle fill="#e68a33" cx="800" cy="323" r="10"/>
  <path fill="url(#gold)" d="M767 308Q776 301 774 279C775 249 825 249 826 279Q824 301 833 308Z"/>
  <path fill="#ffbb38" d="M764 308H836V319H764Z"/>
  <path stroke="#fff3bb" fill="none" d="M786 283q1-12 10-13"/>
</g><circle fill="#ffc758" cx="800" cy="90" r="9"/>
${platforms.map(([from,to,top])=>`<g transform="translate(${100*from} ${410-100*top})">
<path fill="#583343" d="M0 0H${100*(to-from)}V200H0Z"/>
<rect width="${100*(to-from)}" height="20" fill="#e5864c" rx="5"/>
<path d="M3 6H${100*(to-from)-3}" stroke="#ffc666"/>
${Array.from({length:to-from},(_,i)=>`<path d="M${i*100+9} 46l13-9h39l16 9-12 8h-40Z" fill="#77404a" stroke="none"/>`).join("")}
</g>`).join("")}
<g id="hero">
 <rect class="shoe" x="-18" y="25" width="14" height="17" rx="5" fill="#cb7041"/>
 <rect x="6" y="25" width="14" height="17" rx="5" fill="#cb7041"/>
 <rect x="-31" y="-2" width="18" height="30" rx="6" fill="#a65138"/>
 <path d="M-13-6H17L25 28H-19Z" fill="#6ac1aa"/>
 <rect x="-23" y="-35" width="53" height="43" rx="19" fill="#ffe2aa"/>
 <path stroke-width="6" stroke-linecap="round" d="M6-14v4M22-14v4"/>
 <path d="M-27-24C-24-56 22-56 25-24Z" fill="#e24b3a"/>
 <rect x="-30" y="-28" width="63" height="10" rx="5" fill="#ff8350"/>
 <path d="M-18 4l-20 8 7 11 18-7 29-1 2-9Z" fill="#ffd951"/>
</g></g></svg>`
await standalone("constraints","Bell Walk",`<main><header><h1>Bell Walk</h1><button id="reset">↻ Restart</button></header>
<section>${world}<div><span id="note" role="status">Preparing the trail…</span><b>Rings <span id="rings">0</span></b></div></section>
<footer><p>Hold ← or → to walk</p><button id="left" aria-label="Walk left">←</button><button id="right" aria-label="Walk right">→</button></footer></main>`,`
body{background:#161831;color:#fff2cf;display:grid;place-items:center;min-height:100svh;font:600 17px system-ui,sans-serif}
main{width:min(95vw,990px);padding:24px 0}header,footer,section div{display:flex;align-items:center;gap:12px}
header,section div{justify-content:space-between}header{margin-bottom:20px}
h1{font-size:clamp(34px,6vw,54px);letter-spacing:-.045em}
section{border-radius:24px;overflow:hidden;box-shadow:0 12px 40px #09091c52;background:#292949}
svg{display:block;width:100%}.stride .shoe{transform:translate(-8px,-6px)}
section div{padding:18px 24px}b{white-space:nowrap;color:#ffcb71}footer{margin-top:20px}
p{flex:1;color:#c9cbe5}button{border:1px solid #626489;border-radius:14px;padding:12px 18px;background:#302f50}
footer button{font-size:27px;flex-basis:94px;touch-action:none;user-select:none;padding:8px}
button:hover,button:active{background:#4b4d73}
@media(max-width:580px){body{font-size:14px}section div{padding:12px}footer button{flex-basis:64px}footer{gap:8px}}
`)
