import { controls } from "./controls.mjs"
await controls("quality", "Star Census", {
  body: `<canvas aria-label="A sky of stars with striped planets"></canvas>
<nav><label>Pan <input type="range" min="400" max="3200" value="640"></label>
<select aria-label="Resolution"><option value="auto">Adaptive</option><option value="1">High</option><option value=".75">Medium</option><option value=".5">Low</option></select>
<button>Simulate 28 ms</button></nav><aside></aside>`,
  hint: "Pan to count visible stars. Simulated frame costs let you test adaptive resolution on any device.",
  css: "aside{text-align:center;color:var(--accent);margin-top:22px;font:14px monospace}canvas{aspect-ratio:2}"
})
