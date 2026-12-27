import { standalone } from "../shared/standalone.mjs"

await standalone("rooms", "Windward Cup", `<div id="game"></div>`, `
body{background:#fbf5e8;color:#153855;font:16px/1.5 system-ui,sans-serif}
main{width:min(93%,910px,112vh);margin:clamp(16px,5vh,54px) auto 20px}
header,h1,#roster,.row,nav{display:flex;align-items:center}
header,#roster{justify-content:space-between}
header{margin:0 0 18px}
h1{font:italic 700 clamp(27px,5.2vw,54px)/1.08 Georgia,serif;letter-spacing:-.055em;gap:.13em}
h1 svg{width:1.14em}
#status{font-size:14px;font-weight:700;background:#e1eee8;color:#135a5d;padding:6px 14px;border-radius:20px}
[data-arcadekit-surface]{display:block;width:100%;border-radius:20px;background:#95dcde}
section,nav{text-align:center;margin:22px auto 0}
.row,nav{justify-content:center;gap:11px;flex-wrap:wrap}
nav{margin-top:12px;gap:22px}
#roster,#lanes{font-weight:700;font-size:16px;margin:12px 3px;gap:10px}
#lanes{display:flex;align-items:center;justify-content:space-between}
#roster span,#lanes span{overflow-wrap:anywhere}
#red,#coral{color:#b03e26}#blue,#azure{color:#18578f;text-align:right}
.info{margin-top:22px}
button,input{border-radius:12px;border:1.5px solid #153855;background:#fffdf6;padding:11px 21px;font:inherit}
input{margin-left:10px;width:170px;padding:8px 12px;border-color:#93a5ab;color:#153855}
label{display:block;margin-bottom:18px;font-weight:600}
button{font-weight:750;min-height:48px;touch-action:manipulation}
.primary{background:#153855;color:white;min-width:150px}
.accent{background:#ff7959;border-color:#ff7959;color:#251d16}
button:hover:enabled{filter:brightness(1.12)}button:active:enabled{transform:translateY(2px)}
button:disabled{opacity:.72}
a{font-weight:700;color:#166080;text-underline-offset:4px}
output{display:block;font:600 14px/1.3 ui-monospace,monospace;color:#426578;margin-top:16px}
#meter{position:relative;width:min(80%,440px);height:17px;background:#b6d9dc;border-radius:20px;margin:0 auto 22px}
#meter div{position:absolute;left:35%;width:30%;height:100%;background:#299268}
#meter i{position:absolute;top:-6px;margin-left:-4px;width:8px;height:29px;background:#153855;border-radius:6px;border:2px solid #fffdf6}
p{font-size:15px;color:#38576a;text-align:center;margin-top:14px}
@media(max-width:560px){#status{font-size:12px;padding:5px 9px}header{gap:4px}[data-arcadekit-surface]{border-radius:12px}button{padding:10px 14px}#roster{font-size:14px}.row{gap:8px}nav{gap:14px}p,a{font-size:14px}}
`)
