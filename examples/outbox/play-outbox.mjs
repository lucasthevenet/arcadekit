import { controls } from "../shared/controls.mjs"

await controls("outbox", "Parcel Pier", {
  body: `<svg viewBox="0 0 820 310" aria-label="A mail boat crossing the harbor">
  <rect width="820" height="310" fill="#f7cc92"/>
  <circle cx="277" cy="110" r="65" fill="#fff1ad"/>
  <path d="M0 160Q150 83 260 170L420 119L530 151L659 124L820 160V240H0" fill="#ac8a80"/>
  <path d="M0 145L157 192L330 155L472 190L720 145L820 161V218H0" fill="#706676"/>
  <g transform="translate(705 25)"><path d="M0 160L14 41H41L55 160Z" fill="#fff1cf"/>
  <path d="M11 68H44L47 95H8ZM5 121H50L53 145H2Z" fill="#d94f3b"/>
  <path d="M6 45H49V18H6Z" fill="#3f4858"/><rect x="15" y="22" width="25" height="18" fill="#ffcc64"/>
  <path d="M0 18L28-2L55 18Z" fill="#ad392e"/></g>
  <rect y="179" width="820" height="131" fill="#287481"/>
  <g id="water"></g>
  <path d="M689 197L732 167L780 175L820 156V213H700Z" fill="#304a53"/>
  <g id="boat"><path d="M-53 0H52L28 28H-34Z" fill="#ee553c"/><path d="M-48 8H45" stroke="white" stroke-width="5"/>
  <rect x="-32" y="-39" width="50" height="39" rx="5" fill="#fff4e6"/><path d="M-38-39H24" stroke="#bd3d2a" stroke-width="7"/>
  <path d="M-24-25H9V-9H-24Z" fill="#246078"/><path d="M-8-25V-9" stroke="#fff4e6" stroke-width="4"/>
  <rect x="21" y="-18" width="26" height="18" fill="#f9ca72"/><path d="M21-18L34-7L47-18" stroke="#674433" fill="none"/></g></svg>
  <aside><span id="local"></span><span id="award"></span></aside>
  <nav><button id="sail" disabled>Sail</button><button id="lose" disabled>Lose reply</button><button id="retry" disabled>Deliver</button></nav>
  <div role="status"></div>`,
  hint: "Sail once, then lose the reply. Reload and deliver again. The harbor issues one stamp per crossing.",
  paper: "#162e3b", accent: "#ffcf8a", css: `svg{width:100%;border-radius:16px}aside{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:14px;font:bold 15px monospace}div{text-align:center;color:var(--accent);margin-top:18px}`
})
