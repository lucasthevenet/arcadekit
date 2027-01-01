import { standalone } from "../shared/standalone.mjs"

await standalone("cards", "High Card", `<main id="cards"></main>`, `
body{min-height:100dvh;padding:24px;background:#14382b;color:#f2efe2;font:16px/1.5 system-ui,sans-serif}
ul{padding:0;list-style:none}section{margin-top:16px}
button{width:56px;height:78px;margin-right:8px;border:0;border-radius:8px;background:#f2efe2;color:#14382b;font-size:22px}
button:disabled{opacity:.6}`)
