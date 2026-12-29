import { standalone } from "../../../../arcadekit/test/fixtures/shared/standalone.mjs"

await standalone("playground", "Physics Yard", `<div id="game">Loading…</div>
<nav aria-label="Engine"><button value="Jolt">Jolt</button><button value="Rapier">Rapier</button></nav>
<p>Arrows or WASD walk, Space jumps, F throws.</p>`, `
body { font: 16px/1.4 system-ui, sans-serif; color: #17262e; background: #a9d3ea; overflow: hidden }
#game > main, [data-arcadekit-surface] { position: fixed; inset: 0; width: 100%; height: 100%; display: block; outline: none }
header { position: fixed; top: 12px; left: 12px; padding: 8px 14px; border-radius: 10px; background: #fffd; display: grid }
nav { position: fixed; top: 12px; right: 12px; display: flex; gap: 8px }
nav button { padding: 10px 14px; border: 0; border-radius: 10px; background: #fff9; font-weight: 600 }
nav button[aria-pressed=true] { background: #17262e; color: #fff }
body > p { position: fixed; top: 58px; left: 12px; padding: 4px 14px; border-radius: 10px; background: #fff9; font-size: 14px }
.pads { position: fixed; left: 12px; right: 12px; bottom: 16px; display: flex; justify-content: space-between; align-items: end; gap: 12px; pointer-events: none }
.pads button { min-width: 54px; min-height: 54px; margin: 3px; border: 0; border-radius: 14px; background: #fffb; font-weight: 600; pointer-events: auto; touch-action: none; user-select: none; -webkit-user-select: none }
@media (max-width: 480px) { header { top: 66px; right: 12px; left: auto } .walk { max-width: 130px } body > p { display: none } }
`, "packages/jolt/test/fixtures/playground/playground-view.ts")
