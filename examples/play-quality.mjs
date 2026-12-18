import { controls } from "./controls.mjs"
await controls("quality", "Star Census", {
  header: `<div id="ui"></div>`,
  body: `<canvas aria-label="A sky of stars with striped planets"></canvas>`,
  hint: "Pan to count visible stars. Simulated frame costs let you test adaptive resolution on any device.",
  css: `main{display:grid;grid-template-columns:minmax(0,1fr)}#ui,.hud{display:contents}canvas{grid-row:2}
    aside{text-align:center;color:var(--accent);margin-top:22px;font:14px monospace}canvas{aspect-ratio:2}`
})
