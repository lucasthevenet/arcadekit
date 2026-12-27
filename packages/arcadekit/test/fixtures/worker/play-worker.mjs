import { build } from "esbuild"
import { controls } from "../shared/controls.mjs"

const source = await build({ entryPoints: ["packages/arcadekit/test/fixtures/worker/worker-thread.ts"], bundle: true, minify: true, write: false })
await controls("worker", "Little Current", {
  define: { WORKER_SOURCE: JSON.stringify(source.outputFiles[0].text) },
  header: `<header><h1>Little Current</h1></header>`,
  body: `<div id="game"></div>`,
  hint: "Guide the shoal. Hold Rise or Dive to steer. Tap Turn to turn.",
  css: "aside{text-align:center;margin-top:20px;font:14px monospace;color:var(--accent)}[data-arcadekit-surface],button{touch-action:none}[data-arcadekit-surface]{cursor:pointer}",
  paper: "#08233a", accent: "#ffd59d"
})
