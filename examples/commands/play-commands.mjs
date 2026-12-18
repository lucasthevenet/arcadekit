import { controls } from "../shared/controls.mjs"

const trees = Array.from({ length: 60 }, (_, i) => {
  const x = i < 30 ? i * 9 : 585 + (i - 30) * 8
  const y = 120 + Math.sin(i * 34) * 34 + (i < 30 ? x : 800 - x) * .47
  return `<path d="M${x} ${y}l-19 58h9l-19 41h20v90h18v-90h20l-19-41h9z"/>`
}).join("")

await controls("commands", "Trail Radio", {
  header: `<div id="ui"></div>`,
  body: `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><g id="landscape">
    <rect width="800" height="300" fill="#f0c995"/><circle cx="580" cy="114" r="68" fill="#ffedb9"/>
    <path d="M0 134L143 81L161 90L282 31L486 160L632 76L800 139V300H0" fill="#ae786b"/>
    <path d="M202 70L282 31L356 78L288 59L278 67L259 56" fill="#fff2d3"/>
    <path d="M0 106L180 178L354 120L600 197L800 120V300H0" fill="#4f7462"/>
    <path d="M0 180Q115 249 400 200T800 155V300H0" fill="#204441"/>
    <path d="M480 182Q330 211 440 220T300 300H512Q597 225 480 216T480 182" fill="#efae72"/>
    <g fill="#102d31">${trees}</g>
  </g></defs></svg>`,
  hint: "Switch from Marsh to Ridge before the first forecast arrives. Gorge simulates an offline station.",
  paper: "#102d31", accent: "#ffda9a", css: `article{border-radius:16px;overflow:hidden;background:#204441}
  svg{display:block}article div{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:15px 22px}
  strong{font-size:1.5em}button[aria-pressed=true]{background:white;outline:2px solid white;outline-offset:3px}label{margin-inline-start:10px}`
})
