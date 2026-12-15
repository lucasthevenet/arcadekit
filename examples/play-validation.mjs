import { readFile } from "node:fs/promises"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Drop, pegDrop } from "./profiling.ts"
import { standalone } from "./standalone.mjs"

// Ship a real Node recording with the offline page. Verify every tick on the test device.
const tape = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const game = yield* Game.open(Game.fromScene(yield* pegDrop), {}, { seed: 25 })
  const recorder = yield* Replay.record(game, { checkpointInterval: 120 })
  yield* game.send(new Drop({ x: 5.6, burst: true }))
  for (let i = 0; i < 96; i++) yield* game.step()
  return Replay.encode(yield* recorder.stop)
})))

const checks = [
  ["assets", "Asset recovery", "Retry a failed download"],
  ["replay", "Replay parity", "Verify the Node recording"],
  ["save", "Save recovery", "Recover a damaged checkpoint"],
  ["graphics", "WebGL recovery", "Lose and restore the context"],
  ["performance", "Sustained load", "Measure the live simulation"]
]
const body = build => `
<header><nav>
  <svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32">
    <rect width="32" height="32" rx="9" fill="#152d37"/><path d="M12 7h8v4h4v4h3v10h-6v-5H11v5H5V15h3v-4h4zm1 5v4h6v-4z" fill="#8ef2ce" fill-rule="evenodd"/>
  </svg><strong>Arcadekit</strong><b>/</b><span>Production validation</span><small id="engine"></small>
</nav></header>
<main data-build="${build}">
  <section class="title">
    <div><h1>Field test</h1><p>Check game performance and recovery on this device.</p></div>
    <div class="tools">
      <fieldset aria-label="Test duration">
        <label><input type="radio" name="duration" value="8" checked><span>8 sec</span></label>
        <label><input type="radio" name="duration" value="60"><span>1 min</span></label>
        <label><input type="radio" name="duration" value="300"><span>5 min</span></label>
      </fieldset>
      <button id="run"><i></i> <span>Run checks</span></button>
    </div>
  </section>
  <div class="layout">
    <section class="game">
      <div class="bar">
        <span><i></i> PEG DROP <b>/</b> RAPIER 2D</span>
        <span>SCORE <strong id="score">000000</strong></span>
      </div>
      <canvas id="board" aria-label="Peg Drop. Tap, click or press Space to drop a marble during the load test." width="1120" height="840"></canvas>
      <div class="hint"><span id="hint">Marbles drop automatically during the load test.</span>
        <span><b id="inputs">0</b> inputs</span>
      </div>
    </section>
    <section class="panel">
      <div class="heading"><h2>Test results</h2><span id="status" role="status">Ready</span></div>
      <div id="track"><div id="progress"></div></div>
      <ol>${checks.map(([id, label, hint], i) => `
        <li id="${id}"><i>${i + 1}</i><div><strong>${label}</strong><p>${hint}</p></div><small></small></li>`).join("")}</ol>
      <div class="end"><span id="elapsed">0 of 5 passed</span><a id="export" download="arcadekit-validation.json" aria-disabled="true">Export JSON ↓</a></div>
      <p id="problem" role="alert" hidden></p>
    </section>
    <section class="measure">
      <div class="stat"><span>Frame rate</span><strong id="fps">—</strong><small> FPS</small></div>
      <div class="stat"><span>Step p95</span><strong id="tick">—</strong><small> ms</small></div>
      <div class="stat"><span>Frame p95</span><strong id="interval">—</strong><small> ms</small></div>
      <div class="stat"><span>Dropped steps</span><strong id="dropped">—</strong></div>
      <div class="spark"><span>Frame time</span><canvas id="chart" width="400" height="64" aria-label="95th percentile frame interval over time"></canvas></div>
    </section>
  </div>
  <footer>Runs locally. Reports include browser and display details. Nothing is uploaded.</footer>
</main>`
const css = await readFile("examples/validation/style.css", "utf8")
await standalone("validation", "Field test", body, css, "examples/validation/view.ts", {
  __RECORDING__: JSON.stringify(tape)
})
