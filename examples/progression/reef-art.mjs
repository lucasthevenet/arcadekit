const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("")
const gradient = (id, top, bottom) => `<linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`
const shine = (x, y, s, fill = "#fff8bb") => `<path fill="${fill}" transform="translate(${x} ${y}) scale(${s})" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10"/>`
const bubble = (x,y,r) => `<g transform="translate(${x} ${y}) scale(${r/10})">
  <circle r="9" fill="#67ffff22" stroke="#93e8ff" stroke-width="1.6"/>
  <path d="M-6-1Q-5-6 0-6" stroke="white" stroke-width="2.6" stroke-linecap="round" fill="none"/></g>`
function shell(gold) {
  const color = gold ? "#ed7928" : "#94469a"
  return `<symbol id="art-${gold ? "gold" : "pearl"}" viewBox="0 0 100 100">
    <ellipse cx="49" cy="81" rx="31" ry="6" fill="#082c544a"/>
    <g stroke-width="3" stroke-linejoin="round" stroke="${gold?"#993f1c":"#5b347f"}">
      <path d="M49 65Q23 61 17 44Q12 33 22 31Q20 19 32 20Q41 9 49 16Q59 8 68 20Q80 18 80 31Q92 32 83 46Q75 60 49 65Z"
        fill="url(#${gold?"honey":"rose"})"/>
      <path d="M21 36L44 54L30 23L48 49L49 19L53 51L70 22L57 55L79 35L64 56L49 67Z" fill="${color}" stroke="none"/>
      <ellipse cx="50" cy="61" rx="34" ry="15" fill="${gold?"#ad4523":"#77398e"}"/>
      <circle cx="50" cy="49" r="21" fill="url(#${gold?"amber":"ice"})" stroke="${gold?"#ffd636":"#ffc8ff"}"/>
      <ellipse cx="43" cy="41" rx="8" ry="5.5" fill="#fff" stroke="none" transform="rotate(-35 43 41)"/>
      <path d="M16 57Q49 79 84 57Q85 69 75 72Q69 80 60 79Q48 86 38 79Q24 79 24 72Q13 69 16 57Z" fill="url(#${gold?"honey":"rose"})"/>
      <path d="M21 62Q50 79 80 62" stroke="${gold?"#fffab0":"#ffdeeb"}" fill="none"/>
    </g>
    ${shine(73,29,.88)}${shine(19,52,.6)}${gold ? shine(85,15,.67)+shine(10,26,.86) : ""}
  </symbol>`
}
const submarine = `<symbol id="art-sub" viewBox="0 0 110 106">
  <ellipse cx="53" cy="90" rx="40" ry="7" fill="#00325580"/>
  <g stroke="#112945" stroke-width="3.4" stroke-linejoin="round">
    <path fill="#ffb33b" d="M44 39V15Q44 9 49 9H65V18H54V39Z"/>
    <path fill="#fc7950" d="M61 6H69V21H61ZM29 34L14 27L15 48H31ZM17 67L13 84L34 79L36 67Z"/>
    <path fill="#7ecad0" d="M20 53H7Q-1 33 9 33Q16 34 10 53Q21 72 10 74Q-1 72 7 53Z"/>
    <rect x="31" y="20" width="35" height="18" rx="7" fill="#f69122"/>
    <path fill="url(#honey)" d="M12 52C17 21 79 18 96 39Q111 57 94 75C67 100 14 86 12 61Z"/>
    <path d="M19 66Q43 80 94 68Q86 87 52 85Q28 84 19 66Z" fill="#ec7020" stroke="none"/>
    <path d="M21 46Q30 33 46 34" fill="none" stroke="#fff5a1" stroke-width="5" stroke-linecap="round"/>
    <path fill="#fb6b3b" d="M36 65Q29 64 23 60L19 75Q27 80 40 71Z"/>
    <circle cx="68" cy="55" r="26" fill="#247486"/>
    <circle cx="68" cy="55" r="21" fill="url(#glass)"/>
    <path d="M50 63L52 43L60 49Q69 45 75 49L83 42L86 63Q71 85 50 63Z" fill="#faad52" stroke-width="2.3"/>
    <path d="M58 67Q62 57 69 62Q78 58 80 67Q71 80 58 67Z" fill="#fff0ca" stroke="none"/>
    <path d="M62 57V60M77 57V60M68 64H71" stroke-linecap="round"/>
    <path d="M57 42Q65 36 72 38" fill="none" stroke="#fff" stroke-linecap="round"/>
    <path d="M24 55H33" stroke-width="5" stroke-linecap="round"/>
  </g>
  ${bubble(21,14,6)}${bubble(7,24,3.8)}
</symbol>`
const rock = `<symbol id="art-rock" viewBox="0 0 100 100">
  <ellipse cx="50" cy="84" rx="43" ry="8" fill="#052e504f"/>
  <path fill="#18315a" d="M4 74L12 51L37 45L47 32L78 37L94 66L89 82L71 90L27 88L9 84Z"/>
  <path fill="#415585" d="M9 70L14 52L38 49L49 35L72 39L61 73L50 85L20 81Z"/>
  <path fill="#797bc7" d="M14 52L34 41L63 46L48 56L30 59ZM56 60L68 41L81 47L86 56L73 60Z"/>
  <path fill="#243866" d="M24 80L34 60L51 54L56 69L47 79ZM65 85L70 63L88 59L92 73Z"/>
  <path d="M47 49Q48 27 41 10M46 35Q27 32 26 19M48 42Q68 36 66 19M39 30L34 19" stroke="#9b4368" stroke-width="10" fill="none" stroke-linecap="round"/>
  <path d="M46 46Q46 25 40 8M44 32Q26 30 25 17M48 39Q65 34 65 18M38 30L34 18" stroke="#ff7b75" stroke-width="7" fill="none" stroke-linecap="round"/>
  <path d="M21 74Q3 77 6 55Q18 57 21 74Q13 50 20 39Q31 53 21 74M76 80Q67 63 79 54Q84 60 76 80Q79 64 96 62Q94 79 76 80" fill="#159d91"/>
  <path d="M24 74L37 85M74 79L62 87M80 78L93 72" stroke="#41cca2" stroke-width="5" stroke-linecap="round"/>
  <g fill="#8e95da"><circle cx="40" cy="65" r="4"/><circle cx="49" cy="62" r="2"/><circle cx="58" cy="74" r="3"/></g>
</symbol>`
function chest(open) {
  return `<symbol id="art-${open?"vault":"lock"}" viewBox="0 0 100 100">
    <ellipse cx="50" cy="84" rx="42" ry="8" fill="#052c5391"/>
    <g stroke="#4a2939" stroke-linejoin="round" stroke-width="3.2">
      <rect x="14" y="22" rx="14" width="72" height="61" fill="#ba5435"/>
      <path fill="#723748" d="M16 63H84V77H16Z"/>
      <path fill="#e57838" d="M16 30H84V41H16Z"/>
      <path fill="url(#honey)" d="M23 81V29L31 23H40L33 31V81ZM65 81V29L60 23H72L76 29V81Z"/>
      <path fill="#ffca45" d="M10 43H90V54H10ZM12 77H88V85H12Z"/>
      ${open ? `<path fill="#ffe261" d="M11 41Q50 16 89 41Z"/><path d="M50 35L66 49L50 67L34 49Z" fill="#56ffe9"/>` :
       `<path fill="none" d="M40 48V38C40 24 60 24 60 38V48" stroke="#382c43" stroke-width="8"/>
        <rect x="35" y="42" width="30" height="26" rx="6" fill="#ffe36c"/>
        <path d="M47 59L49 52H51L53 59Z" fill="#492540"/>`}
    </g>
    ${shine(82,18,.92)}${shine(15,32,.6)}${open?shine(49,22,1.55):""}
  </symbol>`
}
export const sprites = `<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0" aria-hidden="true">
  <defs>
    ${gradient("honey","#ffff89","#ffaa1e")}${gradient("rose","#ffb4d7","#e061a5")}${gradient("glass","#137ba5","#88ffec")}
    <radialGradient id="ice" cx=".35" cy=".29" r=".73"><stop stop-color="white"/><stop offset=".54" stop-color="#e0fff9"/>
      <stop offset=".79" stop-color="#aecdfc"/><stop offset="1" stop-color="#c887df"/></radialGradient>
    <radialGradient id="amber" cx=".36" cy=".3" r=".71"><stop stop-color="#ffffeb"/><stop offset=".6" stop-color="#fff264"/>
      <stop offset="1" stop-color="#ff8616"/></radialGradient>
    ${shell(false)}${shell(true)}${rock}${submarine}${chest(false)}${chest(true)}
    <symbol id="art-Fins" viewBox="0 0 64 64">
      ${repeat(2,i=>`<g transform="translate(${i*24+14} ${i?7:4}) rotate(21 6 24)" stroke="#113c5a" stroke-width="2.3">
        <path d="M-3 22V11C-3-1 15-2 15 11V23L20 52Q6 48-8 52Z" fill="#3de0c1"/>
        <rect x="0" y="7" width="12" height="18" rx="6" fill="#196592"/>
        <path d="M2 31L1 44M9 31L11 44" stroke="#d7ffbf" stroke-linecap="round" stroke-width="3"/>
      </g>`)}
    </symbol>
    <symbol id="art-Tank" viewBox="0 0 64 64">
      <g transform="rotate(22 32 32)" stroke="#15344d" stroke-width="2.8">
        <path d="M29 17V5H38V17M19 6H33" stroke="#c8f2ff" stroke-width="5"/>
        <rect x="17" y="13" width="30" height="47" rx="12" fill="url(#honey)"/>
        <path d="M24 22V47" stroke="#fffaac" stroke-width="5" stroke-linecap="round"/>
        <path fill="#5994be" d="M16 26H48V33H16ZM17 50H47V57H17Z"/>
      </g>${bubble(49,11,6)}${bubble(56,24,4)}
    </symbol>
    <symbol id="art-Magnet" viewBox="0 0 64 64">
      <g transform="rotate(36 32 32)" stroke="#342d4c" stroke-width="3">
        <path d="M9 14H24V36A8 8 0 0 0 40 36V14H55V37A23 23 0 0 1 9 37Z" fill="#ff6569"/>
        <path fill="#e5f9ff" d="M9 10H24V24H9ZM40 10H55V24H40Z"/>
        <path d="M14 30Q11 46 26 53" stroke="#ffb396" fill="none" stroke-linecap="round"/>
      </g>${shine(48,6,.6)}
    </symbol>
    <symbol id="art-point" viewBox="0 0 24 24"><path fill="#ffbd39" stroke="#ffdf83" stroke-width="2" d="M12 1L22 10L12 23L2 10Z"/><path fill="#fff39d" d="M12 2V11H3Z"/></symbol>
  </defs>
</svg>`
export const icon = name => `<svg aria-hidden="true" class="art ${name}"><use href="#art-${name}"/></svg>`

function kelp(x, height, scale, color) {
  return `<g transform="translate(${x} 517) scale(${scale} ${height/145})">
    <path d="M0 0Q-25-60 3-80Q16-113-4-144Q37-111 13-74Q-9-35 15 0" fill="${color}"/>
    ${repeat(6,i=>`<ellipse cx="${i%2 ? 14 : -12}" cy="${-12-i*15}" rx="8" ry="20" fill="${color}"
      transform="rotate(${i%2?37:-37} ${i%2 ? 14 : -12} ${-12-i*15})"/>`)}
  </g>`
}
/** The sea itself, as one sprite: the view draws it with `<use>`, so the page keeps its static art static. */
export const oceanSprite = `<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0" aria-hidden="true">
  <defs>
    <linearGradient id="blue" x2="0" y2="1">
      <stop stop-color="#1ab6b6"/><stop offset=".46" stop-color="#087e9e"/><stop offset="1" stop-color="#103866"/>
    </linearGradient>
    ${gradient("ray","#adfff960","#40d5de00")}
  <symbol id="art-ocean" viewBox="0 0 700 500" preserveAspectRatio="none">
  <path fill="url(#blue)" d="M0 0H700V500H0Z"/>
  <path fill="url(#ray)" d="M164 0H276L70 363H-45ZM310 0H352L150 396H111ZM403 0H482L382 360H257ZM538 0H580L486 336H421Z"/>
  <path fill="#a7f9e833" d="M0 0H700V11Q590 26 521 17T350 23T123 14T0 23Z"/>
  ${repeat(90, i=>`<circle cx="${i*257%700}" cy="${i*71%500}" r="${i%5*.38+.8}" fill="#99fff9" opacity=".37"/>`)}
  ${repeat(26,i=>`<g opacity=".43">${bubble(i*269%700, i*53%470+17, 2+i%6)}</g>`)}
  ${repeat(8,i=>`<g fill="#064d70" opacity=".32" transform="translate(${(i*193+26)%700} ${(i*109+99)%340}) scale(${i%2?1:-1} 1)"><path d="M-16 0Q-1-16 13 0Q-3 14-16 0L-23 6V-6Z"/></g>`)}
  <path fill="#0b4271" d="M0 264L41 288L69 376L201 425L302 444L362 451L556 413L631 346L674 244L700 233V500H0Z"/>
  ${repeat(20,i=>kelp(i*37,78+Math.cos(i)*44+Math.abs(i-10)*10,i%2?.9:-1,"#09355e"))}
  <path fill="#082b50" d="M0 369Q52 427 137 445L199 432L320 500H0ZM378 500Q560 449 641 407L700 322V500Z"/>
  ${repeat(18,i=>kelp(i*41,31+(i*23%48)+(Math.abs(i-9)>6?54:0),i%2?1:-1,i%3?"#116374":"#178a87"))}
  <path fill="#0d3958" d="M0 478L58 452L122 476L156 465L324 488L436 479L526 488L680 446L700 462V500H0Z"/>
  ${repeat(14,i=>`<ellipse fill="#207081" cx="${i*131%700}" cy="${491-(i*5)%21}" rx="${5+i%5*2}" ry="${2+i%4}"/>`)}
</symbol>
  </defs>
</svg>`
