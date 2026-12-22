import assert from "node:assert/strict"
import { build } from "esbuild"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay, Snapshot } from "arcadekit/replay"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Drop, pegDrop, settings } from "../examples/profiling/profiling.ts"
import { checkReport } from "./production/evidence.ts"
import { matrix } from "./production/matrix.mjs"

const seconds = Number(process.env.VALIDATION_SECONDS ?? (import.meta.env.MODE === "soak" ? 60 : 8))
assert.ok([8, 60, 300].includes(seconds), "Set VALIDATION_SECONDS to 8, 60 or 300")

const { recording, hash } = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const { PegDrop, PegDropLogic } = pegDrop(yield* Rapier2D.make(settings))
  const session = Session.run(Session.local(PegDropLogic, { seed: 25 }), { record: true, checkpointInterval: 120 })
  session.send("0", PegDrop, new Drop({ x: 5.6, burst: true }))
  for (let i = 0; i < 96; i++) yield* session.tick()
  return { recording: Replay.encode(session.recording()), hash: Snapshot.hash(session.checkpoint()) }
})))

const bundle = await build({
  entryPoints: ["test/production/load.browser.ts"], bundle: true, minify: true, write: false, globalName: "trial"
})
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>canvas{display:block;width:min(100%,560px)}</style><main id="game"></main><script src="/trial.js"></script>`

async function drive(page, touch) {
  await page.waitForFunction(() => trial.progress.running)
  const canvas = page.locator("canvas")
  if (touch) await canvas.tap({ position: { x: 64, y: 90 } })
  else await page.keyboard.press("Space")
  await page.waitForFunction(() => trial.progress.inputs > 0)
  if (touch) {
    const { width, height } = page.viewportSize()
    await page.setViewportSize({ width: height, height: width })
    await page.waitForFunction(() => matchMedia("(orientation: landscape)").matches)
    await canvas.tap()
    await page.setViewportSize({ width, height })
    await page.waitForFunction(() => matchMedia("(orientation: portrait)").matches)
  } else await canvas.click()
}

matrix({
  name: "performance-" + seconds, timeout: seconds * 1000 + 75_000,
  files: new Map([
    ["/", { type: "text/html", body: html }],
    ["/trial.js", { type: "text/javascript", body: bundle.outputFiles[0].contents }]
  ]),
  async run({ page, origin, target, entry }) {
    await page.goto(origin)
    const start = () => page.evaluate(args => trial.run(args.recording, args.seconds), { recording, seconds })
    // Interruption must release the original canvas before the next mount.
    const [cancelled] = await Promise.all([
      start(),
      page.waitForFunction(() => trial.progress.running).then(() => page.evaluate(() => trial.cancel()))
    ])
    assert.equal(cancelled, null)
    const [result] = await Promise.all([start(), drive(page, Boolean(target.device))])
    entry.results = result
    assert.ok(result, "Trial ended early")
    checkReport(result, seconds, hash, Boolean(target.device))
    if (process.env.REQUIRE_WEBGL === "1") assert.equal(result.graphics, "Restored")
    const { ticks, fps, p95StepMs, dropped } = result.total
    return {
      summary: `${ticks} ticks · ${fps.toFixed(1)} FPS · ${p95StepMs.toFixed(2)} ms step p95 · ${dropped} dropped · ${result.graphics}`,
      ...result
    }
  }
})
