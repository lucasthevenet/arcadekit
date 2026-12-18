import { standalone } from "./standalone.mjs"

export function sessionPage(id, title, label, hint, controls = "") {
  return standalone(id, title, `<main>
<header><div><small>${label}</small><h1>${title}</h1></div>
<output id="mode" aria-live="polite"></output></header>
<canvas width="800" height="360" aria-label="${title}. ${hint}"></canvas>
<footer><p>${hint}</p><strong id="score"></strong></footer>
${controls}
</main>`, `
:root{color-scheme:dark;font:16px system-ui,sans-serif;background:#0c1121;color:#f3f6ff}
body{min-height:100dvh;display:grid;place-items:center;background:radial-gradient(ellipse at top,#233156,transparent 65%)}
main{width:min(880px,94vw);padding:clamp(8px,3vw,32px) 0}
header,footer,section{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font-size:clamp(32px,6vw,54px);letter-spacing:-.06em;line-height:1.1}
small,output,strong{font:700 13px ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase}
small{color:#a8b6da}output,strong{color:#90f3dc}
canvas{width:100%;display:block;border-radius:18px;outline:1px solid #5f76ac;margin:24px 0 16px;background:#121c34;cursor:pointer}
canvas:focus-visible{outline:3px solid #8ff7dc}
p,label{color:#ced8ef;font-size:15px}section{border-top:1px solid #344462;margin-top:26px;padding:20px 0}
button,select{font:inherit;border:none;border-radius:8px;padding:10px 14px}
button{background:#92f4cd;font-weight:650;color:#0b2630}button:hover{background:#d3ffee}
button:disabled{opacity:.5}select,#end,#drop{background:#253556;color:#fff}
#status{min-height:1.6em;color:#ffc989}label{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
`)
}
