import { controls } from "../shared/controls.mjs"
await controls("quality", "Star Census", {
  header: "", body: `<div id="ui"></div>`,
  hint: "Pan to move the window along the overview. Simulated frame costs change the resolution of the main view.",
  css: `canvas+canvas{margin-top:12px;border-radius:6px}
    aside{text-align:center;color:var(--accent);margin-top:22px;font:14px monospace}`
})
