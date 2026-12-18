// Inline vector art. The game switches the liquid palette when a recipe is selected.
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("")
const icon = (id, body) => `<symbol id="${id}" viewBox="0 0 80 80">${body}</symbol>`
const use = (id, x, y, side) => `<use href="#${id}" x="${x}" y="${y}" width="${side}" height="${side}"/>`
const star = (x, y, r, color = "#ffe4a0") => `<path transform="translate(${x} ${y}) scale(${r / 10})" fill="${color}" d="M0 -12 Q1 -1 9 0 Q1 1 0 12 Q-1 1 -9 0 Q-1 -1 0 -12"/>`
const gradient = (id, ...colors) => `<linearGradient id="${id}" x2="0" y2="1">${colors.map((color, i) =>
  `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join("")}</linearGradient>`

function bottle(id, light, edge, dark, shape) {
  return icon(id, `
    ${gradient(id+"Glass", light, edge, dark)}
    <path fill="#a5563c" stroke="#592d31" stroke-width="2" d="M29 6H51L49 21H31Z"/>
    <rect x="29" y="4" width="22" height="6" rx="3" fill="#f5b86e"/>
    <path fill="#252142" d="${shape}" stroke="#120f2e" stroke-width="6"/>
    <clipPath id="${id}Mask"><path d="${shape}"/></clipPath>
    <g clip-path="url(#${id}Mask)">
      <path fill="url(#${id}Glass)" d="M4 41Q21 33 41 38T79 32V80H4Z"/>
      <path fill="none" stroke="${light}" stroke-width="3" d="M6 40Q21 32 41 37T76 33"/>
      <ellipse cx="40" cy="50" rx="14" ry="13" fill="${light}" opacity=".22"/>
      <path d="M23 34Q10 48 23 63M33 26V20M56 60L58 55" fill="none" stroke="white" opacity=".48" stroke-width="4" stroke-linecap="round"/>
      <path d="M23 67Q45 76 62 63" fill="none" stroke="${light}" opacity=".47" stroke-width="3"/>
      ${star(41,51,9,"#fffce0")}${star(53,44,4)}<circle cx="30" cy="56" r="2" fill="#fff3ca"/>
    </g>
    <path fill="none" d="${shape}" stroke="${light}" stroke-width="2.5"/>
    <rect x="25" y="13" width="30" height="8" rx="4" fill="#b86f40" stroke="#492843" stroke-width="2"/>
    <rect x="26" y="13" width="28" height="4" rx="2" fill="#ffdf8b"/>
    <path d="M29 23Q40 30 52 23L56 31" fill="none" stroke="#f4c16f" stroke-width="2.5"/>
    <path d="M56 27L61 33L56 39L51 33Z" fill="#ffd572" stroke="#a85836"/>
  `)
}

export const sprites = `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>
  ${gradient("leaf","#acf99c","#42cea4","#198477")}
  ${gradient("cap","#ffd984","#efa246","#bb5844")}
  ${gradient("berry","#ff997c","#f74e64","#a22158")}
  ${icon("Moonleaf", `
    <path d="M12 67Q38 49 54 17" stroke="#f9df8e" stroke-width="4" stroke-linecap="round"/>
    <path d="M23 57Q-1 39 21 17Q39 34 23 57M31 46Q25 11 67 7Q65 40 31 46M24 58Q45 37 71 45Q56 76 24 58" fill="url(#leaf)" stroke="#103644" stroke-width="3"/>
    <path d="M21 28L23 55M57 17L28 49M60 50L26 58" fill="none" stroke="#e1ffc1" stroke-width="2" stroke-linecap="round"/>
    ${star(64,32,6)}
  `)}
  ${icon("Starcap", `
    <path d="M28 39Q34 52 22 65Q25 76 49 71Q55 64 45 54L44 34" fill="#ffe3a7" stroke="#653941" stroke-width="3"/>
    <path d="M31 45L45 44L46 51L37 53L34 65L29 65Z" fill="#dc9866"/>
    <g transform="rotate(-12 40 35)">
      <path d="M6 37Q13 26 22 13Q36 -2 52 13Q63 30 74 35Q75 48 42 49Q3 49 6 37" fill="url(#cap)" stroke="#622749" stroke-width="3"/>
      <path d="M10 39Q31 33 69 38Q53 51 10 39" fill="#ffe1a3"/>
      <path fill="none" stroke="#ffe8ac" stroke-width="4" stroke-linecap="round" d="M21 26Q25 17 32 15"/>
      ${star(42,22,8,"#fffae1")}<circle cx="56" cy="29" r="3" fill="#fff1c2"/>
    </g>${star(60,54,6)}
  `)}
  ${icon("Sunberry", `
    <path d="M37 33Q35 14 63 13Q62 31 37 33M37 33Q12 30 15 11Q35 10 37 33" fill="url(#leaf)" stroke="#1e3745" stroke-width="3"/>
    <path d="M37 36Q48 23 41 9" stroke="#e2bb6d" stroke-width="4" fill="none" stroke-linecap="round"/>
    ${[[25,43],[53,41],[42,58]].map(([x,y]) => `<circle cx="${x}" cy="${y}" r="16" fill="url(#berry)" stroke="#601936" stroke-width="3"/>
      <ellipse cx="${x-5}" cy="${y-6}" rx="5" ry="3" fill="#ffe4ba" transform="rotate(-28 ${x-5} ${y-6})"/>`).join("")}
    ${star(67,25,6)}
  `)}
  ${bottle("Rose","#ffb6bc","#ff5e87","#9f205b","M30 17V26A25 25 0 1 0 50 26V17Z")}
  ${bottle("Dew","#affff5","#32cfce","#3868b8","M30 17V26L10 46 26 72H54L70 46 50 26V17Z")}
  ${bottle("Dusk","#e7c9ff","#ae78fb","#6032b4","M30 17V30L11 63Q7 72 19 73H61Q73 72 69 63L50 30V17Z")}
  ${icon("coin", `<circle cx="40" cy="42" r="34" fill="#b9683a"/><circle cx="40" cy="37" r="32" fill="#ffcf65" stroke="#fff1a7" stroke-width="4"/>
    <circle cx="40" cy="37" r="22" fill="#e58d36" stroke="#ba5e2e" stroke-width="2"/>${star(40,37,16,"#fff09a")}`)}
</defs></svg>`

function candle(x, y, h) {
  return `<g transform="translate(${x} ${y})">
    <ellipse cy="2" rx="20" ry="5" fill="#180d2b" opacity=".6"/>
    <rect x="-11" y="-${h}" width="22" height="${h}" rx="4" fill="url(#wax)"/>
    <g transform="translate(0 -${h})">
      <path d="M-11 1 Q-5 -6 10 0V8Q8 14 5 7Q1 2 -2 11T-7 12L-8 6Z" fill="#ffe6a0"/>
      <path d="M0 0V-10" stroke="#682e41" stroke-width="2"/>
      <circle cy="-14" r="46" fill="url(#flameLight)"/>
      <path d="M-2 -4Q-12 -7 1 -31Q14 -4 -2 -4" fill="#ffb146"/>
      <path d="M0 -5Q-6 -6 1 -22Q8 -5 0 -5" fill="#fff9bd"/>
    </g></g>`
}
function book(x, y, width, color, angle) {
  return `<g transform="translate(${x} ${y}) rotate(${angle})">
    <rect width="${width}" height="23" rx="6" fill="${color}" stroke="#22162b" stroke-width="3"/>
    <path d="M16 5H${width-3}V17H16Z" fill="#ce855c"/>
    <path d="M16 7H${width-3}M27 12H${width-9}" stroke="#f5b673" stroke-width="2"/>
    <path d="M9 3V19" stroke="#ffcc70" stroke-width="4"/>
  </g>`
}
function shelf(flip) {
  return `<g transform="${flip ? "translate(700 0) scale(-1 1)" : ""}">
    <path fill="#241933" stroke="#55314b" stroke-width="12" d="M-8 -20H126V265H-8Z"/>
    ${[61,144,229].map((y,i) => `<g transform="translate(0 ${y})">
      <path d="M0 2H125V14H0" fill="#56314d" stroke="#2f1e36" stroke-width="4"/>
      <path d="M0 0H124" stroke="#a1615c" stroke-width="4"/>
      ${i === +flip ? repeat(5, j => `<rect x="${j*19}" y="${-58+j*3}" width="16" height="${56-j*3}" rx="3" fill="${["#6f3b51","#745175","#3c5556"][j%3]}"/>
        <rect x="${j*19+2}" y="-18" width="12" height="3" fill="#d3985b"/>`) :
      use(flip ? "Rose" : "Dusk", -8, -57, 60)+use(i ? "Dew" : "Rose", 40, -71, 74)}
    </g>`).join("")}
    <path d="M108 250V-8H255Q147 53 147 164V250Z" fill="#392240" stroke="#784556" stroke-width="5"/>
    <path d="M139 242V164Q139 52 239 -6" fill="none" stroke="#bc765b" stroke-width="4"/>
    ${repeat(3, j => `<g transform="translate(${92+j*34} -8)">
      <path d="M0 0Q-7 35 1 ${135-j*30}" fill="none" stroke="#45857a" stroke-width="3"/>
      ${repeat(8-j*2, i => `<path transform="translate(-2 ${i*15}) scale(${(i+j)%2 ? -1 : 1} 1)" d="M0 0Q26 -4 21 26Q3 24 0 0"
        fill="${["#254b55","#327269","#3b8c74"][(i+j)%3]}" stroke="#263350" stroke-width="2"/>`)}
    </g>`)}
    <path d="M${flip ? 198 : 182} 0v${flip ? 85 : 125}" stroke="#c99166" stroke-width="1.5"/>
    ${flip ? star(198,98,15) : star(182,139,11)}
  </g>`
}

function woods(y, space, color) {
  return repeat(20, i => {
    const h = (i*13 + space) % 28 + 26 + Math.abs(i-10)*4
    return `<path transform="translate(${140+i*22} ${y}) scale(${(h/60).toFixed(2)})" fill="${color}" d="M-24 12L-9 -12H-17L-6 -29H-12L0 -60L12 -29H6L17 -12H10L24 12V50H-24Z"/>`
  })
}

export const workshop = `<svg class="workshop" viewBox="0 0 700 318" aria-hidden="true">
  <defs>
    ${gradient("sky","#1e204f","#6050a2","#ea84ac","#fba780")}
    ${gradient("wood","#99505a","#663650","#35233d")}
    ${gradient("wax","#ffce79","#c96947")}
    ${gradient("iron","#654382","#2b214f","#171635","#463657")}
    ${gradient("gold","#ffeca0","#dc8553")}
    <radialGradient id="flameLight"><stop stop-color="#ffbd50" stop-opacity=".72"/><stop offset="1" stop-color="#ff7330" stop-opacity="0"/></radialGradient>
    <radialGradient id="shine"><stop stop-color="#fddda0" stop-opacity=".5"/><stop offset="1" stop-color="#ffe79f" stop-opacity="0"/></radialGradient>
    <radialGradient id="magic"><stop stop-color="var(--glow)" stop-opacity=".75"/><stop offset="1" stop-color="var(--liquid)" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="700" height="318" fill="url(#sky)"/>
  ${repeat(65,i => `<circle cx="${150+i*123%404}" cy="${i*127%147}" r="${i%3===0 ? 1.6 : .9}" fill="#f2bdfb"/>`)}
  <circle cx="246" cy="67" r="87" fill="url(#shine)"/>
  <path d="M252 31A36 36 0 1 0 281 79A30 30 0 0 1 252 31" fill="#fff3bd"/>
  ${star(264,56,6)}${star(312,24,5)}${star(438,39,8)}${star(461,88,4)}
  <path fill="#614888" d="M98 186L174 115 203 130 244 102 302 153 336 137 396 152 477 86 539 135 579 90V245H98Z"/>
  <path fill="#473970" d="M120 95L234 179 260 153 327 197 459 129 488 142 556 95V254H120Z"/>
  ${woods(221,4,"#32305d")}${woods(249,20,"#222448")}
  ${shelf(false)}${shelf(true)}
  <path fill="url(#wood)" stroke="#3c2336" stroke-width="7" d="M-6 243H706V325H-6Z"/>
  <path d="M0 248H700M0 279H700M0 309H700" stroke="#ea926c" opacity=".35" stroke-width="3"/>
  <path d="M0 276H700M0 306H700M90 243L3 318M206 243L182 318M450 243L480 318M570 243L666 318" stroke="#342037" opacity=".7" stroke-width="3"/>
  <ellipse cx="350" cy="293" rx="139" ry="17" fill="#22132c" opacity=".8"/>
  ${book(-14,245,127,"#75416a",2)}${book(-2,226,124,"#495369",-1)}${book(-19,204,114,"#9a4053",1)}
  ${candle(38,205,43)}${candle(69,205,25)}${candle(149,264,54)}${candle(181,269,32)}
  ${book(548,235,172,"#903c5b",3)}${book(560,218,137,"#414d62",-2)}
  ${candle(658,216,48)}${candle(627,215,32)}${use("Dew",558,162,59)}
  ${use("Moonleaf",30,243,94)}${use("Sunberry",76,257,66)}
  ${use("Dusk",574,196,104)}${use("Starcap",486,221,74)}${use("Starcap",537,255,52)}
  <g fill="#e09771" stroke="#44243c" stroke-width="2">
    <path d="M250 259L239 294Q244 306 258 298L276 270M450 259L461 294Q456 306 442 298L424 270"/>
    <path d="M261 199C194 176 195 257 255 243L252 231C213 238 212 198 257 211M439 199C506 176 505 257 445 243L448 231C487 238 488 198 443 211" fill="url(#gold)"/>
  </g>
  <path d="M261 185C222 234 226 297 350 297S478 234 439 185Z" fill="url(#iron)" stroke="#16142e" stroke-width="6"/>
  <path d="M250 217Q222 275 310 286Q249 264 262 221M450 217Q478 275 390 286Q451 264 438 221" fill="#c77886" opacity=".55"/>
  <ellipse cx="350" cy="191" rx="107" ry="29" fill="#341e42" stroke="#191427" stroke-width="7"/>
  <ellipse cx="350" cy="187" rx="105" ry="25" fill="#221738" stroke="url(#gold)" stroke-width="8"/>
  <ellipse cx="350" cy="190" rx="98" ry="19" fill="var(--liquid)" stroke="var(--glow)" stroke-width="3"/>
  <ellipse cx="350" cy="184" rx="143" ry="98" fill="url(#magic)"/>
  <path d="M275 187Q324 167 425 188M407 196Q342 211 306 196" fill="none" stroke="var(--glow)" stroke-width="3" stroke-linecap="round"/>
  <g class="aura" fill="none" stroke="var(--glow)" stroke-linecap="round">
    <path d="M337 186C274 132 422 119 349 62" stroke-width="17" opacity=".16"/>
    <path d="M369 183C327 153 428 126 395 89M307 180C260 145 327 129 306 96" opacity=".35" stroke-width="6"/>
  </g>
  ${repeat(15, i => `<circle class="bubble" style="animation-delay:-${(i*0.79).toFixed(2)}s" cx="${289+i*47%128}" cy="185" r="${i*13%6+2}" fill="var(--liquid)" stroke="var(--glow)" stroke-width="1.5"/>`)}
  <path d="M275 226Q350 244 425 226M310 278Q350 289 390 278" stroke="#b57a79" fill="none" stroke-width="2"/>
  ${star(350,254,24)}${star(305,253,6)}${star(395,253,6)}
  <path d="M339 239Q314 254 339 270Q326 254 339 239M361 239Q386 254 361 270Q374 254 361 239" fill="url(#gold)"/>
  <g class="glints">${star(285,135,11)}${star(396,133,9)}${star(354,53,12)}${star(310,103,6)}${star(430,160,6)}${star(105,256,7)}${star(584,217,7)}</g>
</svg>`
