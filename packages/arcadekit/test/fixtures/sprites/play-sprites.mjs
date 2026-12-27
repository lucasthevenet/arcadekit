import { standalone } from "../shared/standalone.mjs"

await standalone("sprites", "Cloud Cart", `<div id="game"></div>`, `
body{background:#2c1b39;color:#fff2d9;font:16px system-ui}
main{width:min(95%,960px);margin:6vh auto}
header,nav{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font:900 clamp(34px,6vw,56px) system-ui;letter-spacing:-2px;color:#ffcf89}
output{font:bold 15px monospace}
[data-arcadekit-surface]{display:block;width:100%;image-rendering:pixelated;margin:18px auto;cursor:pointer}
nav{justify-content:center}button{background:#ffcf89;border:none;color:#452449;padding:12px 18px;border-radius:5px;font-weight:bold;box-shadow:0 4px #b46484}
button:hover{background:white}p{text-align:center;margin-top:24px;color:#eccfe6}`)
