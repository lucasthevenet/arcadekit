import { controls } from "./controls.mjs"

await controls("commands", "Trail Radio", {
  body: `<article><svg viewBox="0 0 800 300" aria-hidden="true">
    <rect width="800" height="300" fill="#f0c995"/><circle cx="580" cy="114" r="68" fill="#ffedb9"/>
    <path d="M0 134L143 81L161 90L282 31L486 160L632 76L800 139V300H0" fill="#ae786b"/>
    <path d="M202 70L282 31L356 78L288 59L278 67L259 56" fill="#fff2d3"/>
    <path d="M0 106L180 178L354 120L600 197L800 120V300H0" fill="#4f7462"/>
    <path d="M0 180Q115 249 400 200T800 155V300H0" fill="#204441"/>
    <path d="M480 182Q330 211 440 220T300 300H512Q597 225 480 216T480 182" fill="#efae72"/>
    <g fill="#102d31" id="trees"></g></svg>
    <div><strong></strong><span></span></div></article>
    <nav><button>Marsh</button><button>Ridge</button><button>Gorge</button>
    <label><input type="checkbox" checked>Radio feed</label></nav>`,
  hint: "Switch from Marsh to Ridge before the first forecast arrives. Gorge simulates an offline station.",
  paper: "#102d31", accent: "#ffda9a", css: `article{border-radius:16px;overflow:hidden;background:#204441}
  svg{display:block}article div{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:15px 22px}
  strong{font-size:1.5em}button[aria-pressed=true]{background:white;outline:2px solid white;outline-offset:3px}label{margin-inline-start:10px}`
})
