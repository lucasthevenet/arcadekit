import assert from "node:assert/strict"
import { parseArgs } from "node:util"
import { build } from "esbuild"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay, Snapshot } from "arcadekit/replay"
import { Drop, pegDrop } from "../examples/profiling.ts"
import { checkReport } from "./production/evidence.ts"
import { matrix } from "./production/matrix.mjs"

const { values } = parseArgs({ options: { target: { type: "string" }, seconds: { type: "string", default: "8" } } })
const seconds = Number(values.seconds)
assert.ok([8, 60, 300].includes(seconds), "Use --seconds 8, 60 or 300")

const { recording, hash } = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const game = yield* Game.open(Game.fromScene(yield* pegDrop), {}, { seed: 25 })
  const recorder = yield* Replay.record(game, { checkpointInterval: 120 })
  yield* game.send(new Drop({ x: 5.6, burst: true }))
  for (let i = 0; i < 96; i++) yield* game.step()
  return { recording: Replay.encode(yield* recorder.stop), hash: Snapshot.hash(yield* game.checkpoint) }
})))

const bundle = await build({
  entryPoints: ["test/production/load.browser.ts"], bundle: true, minify: true, write: false, globalName: "trial"
})
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<canvas style="display:block;width:min(100%,560px)"></canvas><script src="/trial.js"></script>`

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

await matrix({
  name: "performance-" + seconds, target: values.target, timeout: seconds * 1000 + 75_000,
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
