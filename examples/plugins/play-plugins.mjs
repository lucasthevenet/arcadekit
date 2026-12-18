import { controls } from "../shared/controls.mjs"
await controls("plugins", "Kite Festival", {
  body: `<svg viewBox="0 0 820 380" aria-label="Kite flying above a field of poppies">
  <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#6cc2d2"/><stop offset="1" stop-color="#ffedba"/></linearGradient>
  <g id="cloud"><path fill="#ffffff99" d="M0 25a21 21 0 0 1 34-14a28 28 0 0 1 55 4a18 18 0 0 1 28 10Z"/></g></defs>
  <rect width="820" height="380" fill="url(#sky)"/><circle cx="150" cy="90" r="48" fill="#fff0bc"/>
  <use href="#cloud" x="84" y="110"/><use href="#cloud" x="291" y="68"/><use href="#cloud" x="666" y="102"/>
  <path d="M0 250Q200 160 480 300Q620 210 820 250V380H0Z" fill="#7caa72"/>
  <path d="M0 335Q284 240 820 285V380H0Z" fill="#367c5d"/>
  <g id="flowers"></g>
  <path id="line" fill="none" stroke="#3f3f34" stroke-width="1.5"/>
  <g id="kite"><path d="M0 72Q24 95 7 117T25 160" fill="none" stroke="#c04637" stroke-width="3"/>
  <path d="M0-51L-50-6L0 74L50-6Z" fill="#fff6cf"/>
  <path d="M0-51L-50-6H0ZM0-6H50L0 74Z" fill="#ec5344"/>
  <path d="M0-51V74M-50-6H50" stroke="#854632" stroke-width="2"/></g></svg>
  <nav><button id="wind">Stronger wind</button><button id="save">Save</button><button id="load" disabled>Restore</button></nav>
  <div role="status">Weather → Kite</div>`,
  hint: "Save a flight, then change the wind. Restore checks that both plugins still match.",
  paper: "#192e31", accent: "#ffd397", css: "svg{display:block;width:100%;border-radius:16px}div{text-align:center;margin-top:20px;color:var(--accent)}"
})
