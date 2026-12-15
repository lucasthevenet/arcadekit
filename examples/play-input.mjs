import { mkdir, writeFile } from "node:fs/promises"
import { build } from "esbuild"

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { play } from "./examples/input.ts"
      Effect.runFork(play)`,
    resolveDir: process.cwd()
  },
  bundle: true, minify: true, write: false
})

await mkdir("dist", { recursive: true })
await writeFile("dist/input.html", `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gate Rush · Arcadekit</title>
<style>
  * { box-sizing: border-box }
  body { margin: 0; background: #080e1b; color: #f1f5ff; font: 16px/1.5 system-ui, sans-serif }
  main { width: min(94vw, 960px); margin: clamp(18px, 5vh, 64px) auto }
  header, .controls, section, article, .brand, aside { display: flex; align-items: center; gap: 12px }
  .brand, #status, kbd, strong { font: bold 13px/1.2 ui-monospace, monospace; letter-spacing: .06em }
  .brand, #status { text-transform: uppercase; color: #a6b2cd }
  .brand::before { content: ""; width: 24px; height: 11px; transform: skew(-22deg);
    background: repeating-linear-gradient(90deg,#c0acff 0 5px, transparent 5px 8px) }
  header { justify-content: space-between; margin: 6px 0 22px }
  h1 { font-size: clamp(36px, 6vw, 60px); margin: 0; line-height: 1.1; letter-spacing: -.06em; font-weight: 800 }
  h1 em { font-style: normal; color: #c0acff }
  button { font: 650 15px system-ui; border: 1px solid #36415a; border-radius: 9px; color: #d2daf0;
    background: #141f35; padding: 12px 18px; cursor: pointer }
  button:hover { filter: brightness(1.17) }
  #toggle { background: #c0acff; border-color: #c0acff; color: #141029; min-width: 118px }
  section { display: grid; grid-template-columns: 1fr auto 1fr; background: #17223a; border-radius: 14px 14px 0 0;
    padding: 12px 22px }
  article { font-size: 18px; font-weight: 650; color: #ff937b }
  article:last-child { color: #67e2c4; flex-direction: row-reverse }
  strong { font-size: 32px; letter-spacing: -.06em; color: #fff }
  #status { text-align: center; color: #e5ddff }
  .track { background: #293659; height: 4px }
  #progress { height: 100%; width: 0; background: #c0acff }
  canvas { display: block; width: 100%; height: auto; border-radius: 0 0 14px 14px; image-rendering: pixelated }
  canvas:focus-visible { outline: 2px solid #c0acff; outline-offset: 3px }
  aside { justify-content: space-between; gap: 24px; color: #bbcae4; margin: 18px 0; font-size: 14px }
  kbd { color: white; background: #17223a; border: 1px solid #36415a; border-bottom-width: 3px;
    padding: 4px 8px; white-space: pre; border-radius: 5px; margin-right: 5px }
  p { color: #98a9c8; max-width: 76ch; font-size: 15px; margin: 24px auto; text-align: center }
  @media(max-width: 660px) {
    header, aside { flex-wrap: wrap }
    aside { gap: 12px; justify-content: center }
    section { padding: 10px; gap: 4px }
    article { font-size: 14px; gap: 6px }
    strong { font-size: 22px }
    #status { font-size: 11px }
    .controls { gap: 8px }
    button { padding: 9px 12px; font-size: 14px }
    #toggle { min-width: 95px }
  }
</style>
<main>
  <div class="brand">Arcadekit &nbsp;/&nbsp; Local multiplayer</div>
  <header>
    <h1>Gate <em>Rush</em></h1>
    <div class="controls">
      <button id="swap">Swap keys</button>
      <button id="toggle">Start run</button>
    </div>
  </header>
  <section>
    <article><strong id="coral">00</strong> Coral</article>
    <div id="status" aria-live="polite">12 gates</div>
    <article><strong id="mint">00</strong> Mint</article>
  </section>
  <div class="track"><div id="progress"></div></div>
  <canvas aria-label="Gate Rush. Coral on the left, Mint on the right. Steer through the glowing gaps."></canvas>
  <aside>
    <span><kbd id="left">A D</kbd> Coral</span>
    <span><kbd>Space</kbd> Start / pause</span>
    <span><kbd id="right">← →</kbd> Mint</span>
  </aside>
  <p>Line up your ship with each glowing gap to score. Steer with the keys above, drag in either lane,
    or use the left stick on each gamepad. Both players can steer at once on a touchscreen.</p>
</main>
<script>${bundle.outputFiles[0].text}</script>
</html>`)
console.log("Open dist/input.html in a browser.")
