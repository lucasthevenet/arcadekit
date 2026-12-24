// The horizon and harbor extend beyond the desktop frame for taller phone layouts.
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("")
const star = (x, y, s) => `<path transform="translate(${x} ${y}) scale(${s})" fill="#fff4b7" d="M0-8Q1-1 6 0Q1 1 0 8Q-1 1-6 0Q-1-1 0-8"/>`
const glow = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#bloom)"/>`
function pines(x, y, count, color) {
  return repeat(count, i => `<path fill="${color}" transform="translate(${x + 13*i} ${y + (i*5)%11}) scale(${.5 + (i*31)%17/26})"
    d="M0-65L-11-37L-6-39L-16-20L-9-22L-20 0H20L10-22L17-19L7-39L12-37Z"/>`)
}
function home(x, y, size, color) {
  return `<g transform="translate(${x} ${y}) scale(${size})">
    <path fill="#212749" d="M-25 0V-36L-2-60L43-56L58-35V0Z"/>
    <path fill="${color}" d="M-22 0V-35L-1-59L20-34V0Z"/>
    <path fill="#432f56" d="M20 0V-34H54V0Z"/>
    <path fill="#121c3a" d="M31-46V-65H39V-46M-31-29L-2-64H41L63-31H20L-2-54L-19-33Z"/>
    <path fill="#94476a" d="M-3-63H42L62-32H20Z"/>
    <path fill="#e88170" d="M-3-63H42L45-59H0Z"/>
    <path fill="#182849" d="M-4 0V-19H9V0Z"/>
    ${repeat(4, i => `<rect x="${[-16,-5,25,40][i]}" y="${i===1?-37:-21}" width="8" height="12" rx="1" fill="${i===2?"#ef805a":"#ffdf84"}"/>`)}
    ${glow(-1,-30,23)}${glow(34,-15,29)}
  </g>`
}
const pier = `<path fill="#102039" d="M0 0H168V7H0ZM12-9H19V31H12ZM65-6H72V26H65ZM113-6H120V32H113ZM152-9H160V27H152Z"/>
  <path d="M15 22L67 3L118 25L155 4" fill="none" stroke="#142037" stroke-width="5"/>
  <path fill="#513956" d="M0 0H168V3H0ZM144-30H148V0H144Z"/>
  <path fill="#ffcc77" d="M142-38H150V-28H142Z"/>${glow(146,-33,25)}`
const lighthouse = `<g transform="translate(918 194)">
  <path fill="#1b2445" d="M-40 0L-26-103H27L40 0Z"/>
  <path fill="#facb9a" d="M-37 0L-24-105H24L36 0Z"/>
  <path fill="#e1665d" d="M-34-21L-30-50L30-65L33-35ZM-27-74L-25-101H25L26-87Z"/>
  <path fill="#3c346b88" d="M3-104H25L37 0H9Z"/>
  <path fill="#141f3e" d="M-37-108H37V-98H-37ZM-25-140H25V-106H-25ZM-34-139L0-162L35-139Z"/>
  <path fill="#d95159" d="M-30-141L0-164L11-141Z"/>
  <path d="M0-165V-179M-34-108V-120H34V-108" stroke="#172541" stroke-width="3" fill="none"/>
  <circle cy="-178" r="3" fill="#ffe399"/>
  <path fill="#ffc35f" d="M-20-136H18V-111H-20Z"/>
  <path fill="#fff5bf" d="M-14-136H6V-111H-14ZM-15-80H-6V-67H-15ZM-17-47H-7V-34H-17Z"/>
  <path fill="#39284b" d="M-20 0V-13Q-12-23-3-13V0Z"/>
  <path fill="url(#ray)" d="M-18-134L-710-228L-680 12L-18-112Z"/>
  ${glow(-5,-122,87)}${glow(-5,-122,40)}
</g>`

const ferry = `<g id="ferry">
    <ellipse rx="99" ry="7" fill="#0b203f" opacity=".68"/>
    <g fill="#f2d6ce" opacity=".55" class="smoke">
      <circle cx="-34" cy="-86" r="7"/><circle cx="-48" cy="-93" r="9"/><circle cx="-66" cy="-98" r="6"/>
    </g>
    <path fill="#1a2040" d="M-42-40L-46-78H-22L-19-40Z"/>
    <path fill="#fb7056" d="M-44-70H-22L-21-58H-43Z"/>
    <path d="M10-47V-105M-15-84H34" fill="none" stroke="#253455" stroke-width="4"/>
    <path fill="#ff7053" d="M9-105Q-4-113-23-102L-13-98L-24-92Q-6-98 9-92Z"/>
    <path fill="#ffdfa1" stroke="#222243" stroke-width="3" d="M-58-14V-50H-14V-71H35L40-49H52L56-16Z"/>
    <path d="M-65-49H61M-20-70H41" stroke="#203457" stroke-width="6" stroke-linecap="round"/>
    <path d="M-61-53H58M-21-74H40" stroke="#f5724e" stroke-width="4" stroke-linecap="round"/>
    <path fill="#2e4866" d="M-9-65H3V-54H-9ZM8-65H22V-54H8ZM27-65H34L37-54H27Z"/>
    ${repeat(6,i=>`<rect x="${i*17-51}" y="-42" width="13" height="17" rx="3" fill="#ffb74d" stroke="#63324a" stroke-width="3"/>${glow(i*17-45,-35,20)}`)}
    <path d="M-92-38V-23M-76-38V-23M-62-38V-23M-92-36H-60M52-37H86V-24M69-37V-20" fill="none" stroke="#26314e" stroke-width="3"/>
    <path fill="#142441" d="M-101-27Q25-19 103-38L73-1H-85Z"/>
    <path fill="#ee5548" d="M-92-13Q-1-8 86-20L75-3H-85Z"/>
    <path fill="none" d="M-101-27Q25-19 103-38" stroke="#f7ab65" stroke-width="4"/>
    <circle cx="-51" cy="-20" r="11" fill="#24304c" stroke="#fff0c2" stroke-width="5"/>
    <circle cx="-51" cy="-20" r="11" fill="none" stroke="#df5c40" stroke-width="5" stroke-dasharray="8 9.28"/>
    <circle cx="10" cy="-107" r="4" fill="white"/>${glow(10,-107,21)}
    <path d="M-111 1H82M-64 9H-19M25 10H59" stroke="#88e1eb" fill="none" stroke-width="3" stroke-linecap="round"/>
</g>`
const harbor = `
    <linearGradient id="dusk" x2="0" y2="1">
      <stop stop-color="#0b1635"/><stop offset=".45" stop-color="#24458a"/><stop offset=".83" stop-color="#a372ae"/><stop offset="1" stop-color="#ffac89"/>
    </linearGradient>
    <linearGradient id="sea" x2="0" y2="1">
      <stop stop-color="#57b4bd"/><stop offset=".17" stop-color="#3078a0"/><stop offset=".55" stop-color="#18496e"/><stop offset="1" stop-color="#0c1c3b"/>
    </linearGradient>
    <radialGradient id="bloom">
      <stop stop-color="#fff2a3" stop-opacity=".85"/><stop offset=".4" stop-color="#ffbb50" stop-opacity=".27"/><stop offset="1" stop-color="#ffbd45" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ray">
      <stop stop-color="#fee4a6" stop-opacity="0"/><stop offset="1" stop-color="#fff7ae" stop-opacity=".42"/>
    </linearGradient>
  <g id="harbor">
  <path fill="url(#dusk)" d="M0-150H1080V220H0Z"/>
  ${repeat(162,i=>`<circle class="star" cx="${i*367%1080}" cy="${i*61%293-140}" r="${.6+i%5*.24}" opacity="${.4+i%4*.15}" fill="#fff3c2"/>`)}
  ${[[143,64],[266,39],[335,104],[82,121],[455,56],[585,29],[679,129],[782,96],[1012,39],[986,103],[514,-36],[342,-68]].map(([x,y],i)=>star(x,y,.58+(i%3)*.24)).join("")}
  <circle cx="712" cy="79" r="76" fill="#ffdbbd1f"/><circle cx="712" cy="79" r="57" fill="#ffdbbd25"/>
  <circle cx="712" cy="79" r="42" fill="#fff0b2"/>
  <path d="M0 79Q54 67 87 86Q161 80 198 101H0ZM600 102Q637 87 679 97Q746 100 776 109H585ZM351 126Q380 116 429 128H334ZM1072 71Q993 69 966 82H1080Z" fill="#fdb9b8" opacity=".38"/>
  <path fill="#5b6096" d="M0 201L111 112L171 144L210 121L302 172L373 125L429 161L472 149L542 190L589 161L615 176L701 127L759 163L854 115L1080 219H0Z"/>
  <path fill="#414e86" d="M0 214L127 139L251 182L312 140L452 200L509 165L570 194L682 156L736 180L810 137L1020 201L1080 225H0Z"/>
  <path fill="#323c70" d="M0 174Q230 123 354 190L478 211H0ZM654 214L862 144L1080 151V231Z"/>
  <path fill="url(#sea)" d="M0 209H1080V610H0Z"/>
  <path fill="#122043" opacity=".6" d="M0 213H360L294 224L321 228L210 239L254 249L80 274L103 280L0 311ZM1080 215H777L843 239L807 244L994 276L954 285L1080 302Z"/>
  ${repeat(245,i=>`<rect x="${i*163%1172-59}" y="${217+i*83%367}" width="${12+(i%12)*7}" height="${1+i%4}" rx="2" fill="${["#53cede","#0c204a","#b4f4e6"][i%3]}" opacity="${.11+(i%7)*.035}"/>`)}
  ${[[707,184,33],[115,99,19],[920,108,19],[281,60,10]].map(([x,w,n])=>repeat(n,i=>`<rect x="${x+Math.sin(i*3.72)*w*(.05+i/(n*4))-w*.24}" y="${213+5.5*i}" width="${w*(.27+(i%5)*.074)}" height="${2+i%3}" fill="#ffdc96" rx="2" opacity="${.8-.69*i/n}"/>`)).join("")}
  ${pines(0,190,17,"#1c305e")}${pines(811,205,23,"#172853")}
  <path fill="#152245" d="M0 138L103 173L276 185L363 213H0ZM804 190L849 170L912 183L1080 150V215H743Z"/>
  ${home(117,181,.9,"#d78378")}${home(179,196,.79,"#d6998a")}${home(247,202,.61,"#d07568")}${home(64,182,1.11,"#ffb77b")}
  ${lighthouse}${home(977,192,.94,"#bd7871")}${pines(1024,194,6,"#0d213b")}${pines(-2,198,5,"#0d213b")}
  <path fill="#111f39" d="M0 175L64 194L155 185L236 209L303 219H0ZM1080 189L967 188L943 183L859 194L761 224H1080Z"/>
  <path fill="#264262" d="M0 182L61 196L34 200L117 220H0ZM810 212L880 195L919 203L876 205L940 218H794Z"/>
  <g transform="translate(211 210)">${pier}</g>
  <g transform="translate(865 218) scale(-.86 .8)">${pier}</g>
  </g>
  ${ferry}
  <g id="shore">
  <path fill="#0c1b32" d="M0 348L44 362L62 391L127 410L195 551H0ZM1080 370L1023 387L983 439L944 445L798 631H1080Z"/>
  <path fill="#1a3850" d="M0 348L44 361L58 381L33 370L14 408ZM65 394L125 410L105 428ZM1080 370L1023 387L1008 412L1058 396Z"/>
  ${repeat(22,i=>star((101+i*217)%880+63,244+i*53%251,.3+i%3*.2))}
  </g>`

// The glass and the glow light up, so the view draws them itself: the glass under the cage, the glow over it.
const buoy = `<g id="float">
    <ellipse cx="54" cy="95" rx="49" ry="9" fill="#0b2245" opacity=".68"/>
    <path d="M8 92Q-7 101 35 104M80 106Q112 103 101 94M36 109H66" stroke="#82dfe8" stroke-width="3" stroke-linecap="round" fill="none"/>
  </g>
  <g id="buoy">
    <path d="M19 73Q54 61 89 73L80 93Q54 101 28 93Z" fill="#e56744"/>
    <path d="M22 81Q54 88 86 81L83 88Q54 94 25 88Z" stroke="none" fill="#ffe5a8"/>
    <ellipse cx="54" cy="73" rx="35" ry="8" fill="#ffb457"/>
    <path fill="#ac3f3e" d="M35 72L42 45H66L73 72Q53 78 35 72Z"/>
    <circle cx="54" cy="13" r="6" fill="none"/>
    <path d="M34 52V26H74V52L66 58H42Z" fill="#293952"/>
    <path d="M32 26L43 16H65L76 26Z" fill="#fa8347"/>
  </g>
  <g id="cage">
    <path d="M47 28V53M61 28V53"/>
    <path d="M40 62H51L50 70H38Z" fill="#fbd191" stroke="none"/>
  </g>`

const moss = `<clipPath id="port"><circle cx="75" cy="75" r="72"/></clipPath>
  <g id="moss">
  <circle cx="75" cy="75" r="73" fill="#38758a" stroke="#dcac65" stroke-width="3"/>
  <g clip-path="url(#port)">
    <path d="M0 86Q32 57 74 79T150 58V150H0Z" fill="#234667"/>
    ${star(19,63,.9)}${star(126,36,.72)}
    <g stroke="#352338" stroke-width="4" stroke-linejoin="round">
      <path fill="#f3a52d" d="M18 155Q16 110 50 103L108 105Q136 116 135 155Z"/>
      <path fill="#ffcd4b" d="M21 99L44 96L80 122L108 96L134 104L104 129L91 140L77 130L54 141L44 120Z"/>
      <path fill="#188c87" d="M46 112L51 127Q77 139 105 116L117 142L103 151L91 130Q62 143 46 112Z"/>
      <circle cx="32" cy="63" r="15" fill="#a45b40"/><circle cx="115" cy="60" r="14" fill="#a45b40"/>
      <circle cx="32" cy="63" r="7" fill="#673838" stroke="none"/><circle cx="115" cy="60" r="6" fill="#673838" stroke="none"/>
      <path fill="#b26742" d="M29 75C30 30 113 24 118 73C146 121 39 139 23 96Q19 85 29 75Z"/>
      <path fill="#edac67" stroke="none" d="M41 87Q36 52 81 50Q109 50 115 80Q120 114 74 114Q38 113 41 87Z"/>
      <path fill="#ffe1a3" stroke="none" d="M33 85Q50 93 68 80Q82 65 98 78Q105 86 120 85Q122 108 90 115Q44 122 33 85Z"/>
      <path d="M71 94Q78 102 85 92Q89 99 96 92M85 92V86" fill="none" stroke-width="3" stroke-linecap="round"/>
      <path d="M75 80Q83 76 94 79Q97 84 86 89Q76 88 75 80Z" fill="#352338" stroke-width="2"/>
      <g fill="#251c31" stroke="none"><ellipse cx="59" cy="73" rx="5" ry="7"/><ellipse cx="105" cy="71" rx="5" ry="7"/></g>
      <g fill="#fffbea" stroke="none"><circle cx="61" cy="71" r="2"/><circle cx="107" cy="69" r="2"/></g>
      <path d="M50 89L15 81M48 95L18 98M108 87L137 76M111 92L139 91" stroke-linecap="round" stroke-width="2.4"/>
      <g transform="rotate(-7 75 45)">
        <path d="M37 48Q4 26 38 18Q87-4 114 21Q126 31 108 43Z" fill="#203253"/>
        <path d="M35 38L110 34L108 47L37 53Z" fill="#ffb83c"/>
        <path d="M36 49Q64 59 114 50Q136 45 109 41Q62 38 36 49Z" fill="#122039"/>
        <circle cx="79" cy="30" r="13" fill="#384d68" stroke="#ffcf61" stroke-width="2.5"/>
        <path d="M79 24V37M72 31Q79 42 86 31M75 28H83" fill="none" stroke="#ffcf61" stroke-width="2.5"/>
      </g>
    </g>
  </g>
  </g>`

const icons = `<g id="anchor" fill="none" stroke="currentColor" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="28" cy="10" r="6"/><path d="M28 16V50M17 23H39M6 34Q8 45 28 51Q48 45 50 34M3 41L6 32L14 36M42 36L50 32L53 41"/>
  </g>
  <g id="badge">
    <path fill="#b75140" d="M11 23L8 43L17 39L22 44L25 28L28 41L35 37L39 41L33 22Z"/>
    <circle cx="22" cy="18" r="16" fill="#e89e42" stroke="#ffdb83" stroke-width="3"/>
    <path d="M22 5L25 14L35 14L27 20L30 30L22 24L14 30L17 20L9 14L19 14Z" fill="#fff6ae"/>
  </g>
  <path id="again-icon" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
    d="M4 4V11H11M4 11A8 8 0 1 1 6 18"/>`

/** Everything the view draws by reference. */
export const art = `<svg style="position:absolute;width:0;height:0" aria-hidden="true"><defs>
${harbor}${buoy}${moss}${icons}
</defs></svg>`
