import { standalone } from "./standalone.mjs"

/** Shared responsive shell for hands-on API examples. */
export async function controls(name, title, {
  body, hint = "", header = `<header><h1>${title}</h1><output></output></header>`,
  ink = "#fff5e1", paper = "#101625", accent = "#a4f2cb", css = "", define
}) {
  await standalone(name, title, `<main>${header}
${body}${hint ? `<p>${hint}</p>` : ""}</main>`, `
:root{--accent:${accent};--paper:${paper};--ink:${ink}}
body{background:var(--paper);color:var(--ink);font:16px/1.5 system-ui}
main{width:min(93%,860px);margin:6vh auto}
header,nav,label{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{margin-bottom:18px}
h1{font:bold clamp(34px,6vw,56px)/1.08 Georgia;letter-spacing:-1px}
output{font:bold 15px monospace;color:var(--accent)}nav{justify-content:center;margin-top:20px}
button,select{border:0;border-radius:8px;background:var(--accent);color:var(--paper);padding:11px 20px;font:inherit;font-weight:bold}
button:hover{filter:brightness(1.13)}button:focus-visible{outline-color:var(--ink)}
button:disabled{opacity:.55}[data-arcadekit-surface]{display:block;width:100%;border-radius:16px}
input{accent-color:var(--accent)}p{margin:18px auto;text-align:center;opacity:.85}
@media(max-width:520px){main{margin:3vh auto}button,select{padding:10px 13px}nav{gap:8px}}
${css}`, undefined, define)
}
