import { controls } from "../shared/controls.mjs"

await controls("accessibility", "Bell Garden", {
  body: `<section role="group"></section><div id="caption" aria-hidden="true"></div>
<nav><button id="reset"></button><select aria-label="Language / اللغة"><option value="en">English</option><option value="ar">العربية</option></select></nav>
<footer></footer>`,
  hint: "", paper: "#133936", accent: "#ffe598", css: `
main{font-size:calc(1rem * var(--text-scale));padding-bottom:var(--safe-bottom)}
h1{font-size:clamp(1.65em,6vw,3em)}output{font-size:1.2em}
section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3%;margin:2em auto 1em}
section button{display:grid;justify-items:center;background:#23625a;color:var(--ink);padding:22px 1px;gap:12px}
svg{width:min(85%,120px);aspect-ratio:1}
#caption{min-height:2em;text-align:center;color:var(--accent)}
footer{display:flex;justify-content:center;flex-wrap:wrap;gap:14px;margin:2em auto .7em}
footer label{gap:4px}input{width:1.1em;height:1.1em}
[data-high-contrast=true]{--paper:black;--ink:white;--accent:#ff0;background:black;color:white;outline:4px solid white}
[data-high-contrast=true] section button{background:black;border:2px solid white}
[data-reduced-motion=false] section button:active svg{transform:rotate(18deg)}
[dir=rtl] h1{letter-spacing:normal}`
})
