import { standalone } from "../shared/standalone.mjs"

// The whole page is the local scene's view, so the file around it is a mount point and a stylesheet.
await standalone("turns", "Orchard Draft", `<div id="game"></div>`, `
body{background:radial-gradient(#42816a 1px,transparent 1.5px) 0 0/18px 18px,#286654;color:#372a24;
min-height:100svh;font:550 16px system-ui,sans-serif;display:grid;place-items:center}
#game{display:contents}
main{width:min(94vw,880px);padding:20px 0 26px}
header,.scores,.player,.stage,footer{display:flex;align-items:center;justify-content:space-between}
header{margin:0 5px 20px;color:#fffae6}
h1,h2,.card strong,.player b{font-family:Georgia,serif;font-weight:900;letter-spacing:-.045em}
h1{font-size:clamp(27px,7vw,54px);text-shadow:0 4px #154f42}
em{color:#ffcd74}
button{background:none;border:0;padding:0}
#reset,#next{border-radius:25px;font-weight:bold;padding:10px 18px}
#reset{border:1px solid #9fc7af;background:#195849}
#next{background:#246653;color:white;padding:12px 38px}
#next:hover,#reset:hover{background:#153f37}
section{background:#fff7de;border-radius:30px;border:3px solid;box-shadow:0 7px #30291ec2;padding:4% 5% 2%;text-align:center}
.scores{gap:3%;margin-bottom:24px}
.player{width:49%;border-radius:20px;background:#ffe3ae;padding:8px 20px 8px 10px;text-align:left;gap:10px}
.player.hare{background:#e7e3f7}
.player svg{width:20%;max-width:72px}
.player div{flex:1}
.player strong{font-size:19px}
.player span{display:block;font-size:14px;font-weight:500}
.player b{font-size:40px}
.stage{justify-content:center;gap:8px;color:#286654;text-transform:uppercase;letter-spacing:1.6px;font-size:13px;font-weight:850}
h2{font-size:clamp(22px,4.4vw,40px);margin:7px auto}
#hint,#keys{color:#6a5745}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:3%;margin:28px 0 14px}
.card{background:#ffe2b4;position:relative;border:2px solid #513725;border-radius:21px;box-shadow:0 5px #513725;padding:4% 3% 8%}
#Pear{background:#e2efbe}
#Plum{background:#e6ddfb}
.card:enabled:hover{translate:0 -5px;box-shadow:0 10px #513725}
.card svg{display:block;width:83%;margin:auto}
.card b{position:absolute;top:6%;left:6%;padding:4px 9px;background:#fffbe4;border-radius:25px;border:1.5px solid #513725}
.card strong{font-size:clamp(20px,4vw,30px);display:block}
.card span{display:inline-block;background:#fff9e6b0;padding:3px 15px;border-radius:20px;font-size:14px;margin-top:6px}
.taken{opacity:.65;box-shadow:none;translate:0 5px}
footer{justify-content:center;min-height:66px}
kbd{background:#fffdf4;border:1px solid #a6967d;border-radius:5px;padding:2px 6px;font-weight:800}
@media(max-width:610px){
  main{width:96vw}section{padding:4% 3% 2%;border-radius:20px}header{margin-bottom:14px}
  #reset{font-size:13px;padding:8px 10px}.player{display:grid;grid-template-columns:1fr auto;gap:3px;padding:7px 9px;border-radius:14px}
  .player svg{width:45px}.player b{font-size:30px;grid-area:1/2}.player div{grid-column:1/-1}
  .player strong{font-size:15px}.player span{font-size:11px}.stage{font-size:11px}
  .scores{margin-bottom:18px}#hint,#keys{font-size:13px;text-wrap:balance}
  .cards{gap:2%;margin:18px 0 9px}.card{border-radius:14px;padding:0 0 10px}
  .card b{font-size:12px;padding:2px 6px;display:inline-block;position:static;margin:8px auto 0}
  .card svg{width:100%}.card span{padding:3px 5px;font-size:11px}
}
`)
