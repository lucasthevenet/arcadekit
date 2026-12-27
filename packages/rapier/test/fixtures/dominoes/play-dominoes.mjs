import { standalone } from "../../../../arcadekit/test/fixtures/shared/standalone.mjs"

await standalone("dominoes", "Domino Run", `<main>
  <div class="brand"><i></i> Arcadekit &nbsp;/&nbsp; Rapier 3D</div>
  <div id="ui"></div>
  <footer>Tap the board to tip the first tile. With the board focused, press Space to start or R to reset.</footer>
</main>`, `
  body { background: #f6f4ef; color: #172e38; font: 16px/1.4 system-ui,sans-serif }
  main { width: min(94vw,1000px); margin: clamp(20px,4.5vh,56px) auto }
  header, nav, .brand, section, .counter { display: flex; align-items: center; gap: 10px }
  .brand, small { font: 600 12px/1.5 ui-monospace,monospace; letter-spacing: .11em; text-transform: uppercase; color: #50616b }
  .brand i { background: #ec5f38; height: 16px; width: 7px; border-radius: 2px; transform: skew(-22deg); box-shadow: 10px 0 #f0aa2b,20px 0 #28a792; margin: 0 22px 0 4px }
  header { margin: 6px 0 22px; gap: 16px; justify-content: space-between; flex-wrap: wrap }
  h1 { font-size: clamp(38px,5vw,56px); letter-spacing: -.055em; line-height: 1.15 }
  button { background: transparent; border: 1px solid #bdc8c8; padding: 12px 18px; color: inherit;
    font: 650 15px system-ui,sans-serif; cursor: pointer; border-radius: 10px }
  button:hover:enabled { background: #e1e6e5 }
  #push { color: white; background: #116653; border-color: #116653; min-width: 145px }
  #push:hover:enabled { background: #0a5040 }
  #push:disabled { background: #d7e9e0; border-color: transparent; color: #1c6552; cursor: default }
  #ui:empty::before { content: "Loading…" }
  .table { position: relative }
  .timer { position: absolute; top: 4%; right: 2%; border-radius: 7px; padding: 6px 11px;
    color: #f6f4ef; background: #092735dc; font: 600 15px ui-monospace, monospace; pointer-events: none }
  section { padding: 18px 28px; gap: 48px; border-radius: 0 0 18px 18px; background: white; box-shadow: 0 4px 18px #17384e0a }
  [data-arcadekit-surface] { border-radius: 18px 18px 0 0; display: block; width: 100%; height: auto; background: #113546; cursor: pointer }
  [data-arcadekit-surface]:focus-visible { outline-offset: -3px; outline: 3px solid #4ac7ac }
  section > div:first-child { flex: 1 }
  section > div:last-child { min-width: 110px }
  strong { display: block; font-size: 26px; font-variant-numeric: tabular-nums; letter-spacing: -.02em }
  .counter { gap: 5px }
  .counter strong { min-width: 1.4em }
  .counter span, footer { color: #50616b }
  .bar { flex: 1; margin: 0 0 0 16px; height: 8px; border-radius: 6px; background: #e8eeed; overflow: hidden }
  #progress { width: 0; height: 100%; background: #1aa78d }
  footer { font-size: 15px; margin-top: 16px }
  @media(max-width:700px) {
    .timer { font-size: 12px; padding: 3px 7px }
    nav { width: 100% }
    button { flex: 1; padding: 11px 4px; font-size: 14px }
    #push { flex: 1.4; min-width: 0 }
    section { gap: 15px; padding: 14px; justify-content: space-between }
    section > div:first-child { flex: none }
    section > div:last-child { min-width: 80px }
    strong { font-size: 20px }
    small { font-size: 10px }
    .bar { display: none }
  }
`, "packages/rapier/test/fixtures/dominoes/dominoes-view.ts")
