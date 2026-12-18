import { build } from "esbuild"
import { controls } from "../shared/controls.mjs"

const source = await build({ entryPoints: ["examples/worker/worker-thread.ts"], bundle: true, minify: true, write: false })
await controls("worker", "Little Current", {
  define: { WORKER_SOURCE: JSON.stringify(source.outputFiles[0].text) },
  body: `<canvas width="800" height="400" aria-label="Shoal of fish" tabindex="0"></canvas>
<nav><button id="turn">Turn</button><button id="up">Rise ↑</button><button id="down">Dive ↓</button>
<button id="pause">Pause</button></nav><aside>Connecting…</aside>`,
  hint: "Guide the shoal. Hold Rise or Dive to steer. Tap the water to turn.",
  css: "aside{text-align:center;margin-top:20px;font:14px monospace;color:var(--accent)}canvas,button{touch-action:none}canvas{cursor:pointer}",
  paper: "#08233a", accent: "#ffd59d"
})
