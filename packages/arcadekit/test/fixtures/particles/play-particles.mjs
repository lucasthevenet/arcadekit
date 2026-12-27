import { controls } from "../shared/controls.mjs"

await controls("particles", "Night Bloom", {
  header: "", body: `<div id="ui"></div>`,
  hint: "Tap to scatter sparks. Drag across the night sky to draw a glowing trail.",
  paper: "#17122b", accent: "#fac590", css: "[data-arcadekit-surface]{cursor:crosshair}"
})
