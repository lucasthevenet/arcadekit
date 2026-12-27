import { standalone } from "../../../../arcadekit/test/fixtures/shared/standalone.mjs"

await standalone("lighting", "Lantern Hill", `<main>
<div id="ui"></div>
<p>Turn on the lights at sunset. Pull the camera back to simplify the island.</p></main>`, `
body{background:#181e32;color:#ffe8cd;font:16px system-ui}main{width:min(94%,830px);margin:6vh auto}
h1{font:italic bold clamp(38px,6vw,58px) Georgia;letter-spacing:-1px}
[data-arcadekit-surface]{display:block;width:100%;margin:18px auto 22px;border-radius:18px}
#ui:empty::before { content: "Loading…" }
nav,label{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
input{accent-color:#ffb376}button{background:#ffb376;color:#181e32;padding:12px 28px;font-weight:bold;border:none;border-radius:24px}
p{margin-top:20px;color:#b9c8dd}output{font:bold 15px monospace}`, "packages/three/test/fixtures/lighting/lighting-view.ts")
