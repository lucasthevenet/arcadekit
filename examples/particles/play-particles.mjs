import { controls } from "../shared/controls.mjs"

await controls("particles", "Night Bloom", {
  body: `<canvas width="860" height="430" aria-label="Field of glowing sparks"></canvas>
  <nav><button id="burst">Bloom</button><button id="pause">Pause</button><button id="clear">Clear</button></nav>`,
  hint: "Tap to scatter sparks. Drag across the night sky to draw a glowing trail.",
  paper: "#17122b", accent: "#fac590", css: "canvas{touch-action:none;cursor:crosshair}"
})
