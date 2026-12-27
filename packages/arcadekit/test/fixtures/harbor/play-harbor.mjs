import { standalone } from "../shared/standalone.mjs"

await standalone(
  "harbor",
  "Harbor Rush",
  `<main id="ui"></main>`,
  `body { margin: 0; background: #071021; color: #eef3ff; font: 16px/1.5 system-ui, sans-serif }
  #ui { width: min(94vw, 980px); margin: 24px auto }
  h1 { font-size: clamp(28px, 6vw, 52px); letter-spacing: -.04em }
  .menu { list-style: none; padding: 0; display: grid; gap: 6px }
  .menu li { padding: 8px 14px; border: 1px solid #27344f; border-radius: 8px; background: #101c33 }
  .menu li[data-at="on"] { background: #c0acff; color: #141029; font-weight: 700 }
  .settings { border-collapse: collapse; width: 100% }
  .settings th, .settings td { text-align: left; padding: 6px 10px; border-bottom: 1px solid #27344f }
  .settings tr[data-at="on"] th { color: #c0acff }
  .race { display: grid; gap: 12px }
  .course { width: 100%; max-width: 420px; fill: #67e2c4; background: #0d1830; border-radius: 12px }
  .hud { display: flex; gap: 12px; align-items: center; background: #101c33; border-radius: 10px; padding: 8px 14px }
  .boost { font: inherit; background: #c0acff; color: #141029; border: 0; border-radius: 8px; padding: 6px 12px }
  .pause [data-open] { border: 0 }
  .pause { background: #0d1830; border: 1px solid #c0acff; border-radius: 12px; padding: 16px; display: grid; gap: 12px }
  .countdown { font-size: 40px; font-weight: 800; margin: 0 }
  .scoreboard { margin: 0 }`,
  "packages/arcadekit/test/fixtures/harbor/harbor-view.ts"
)
