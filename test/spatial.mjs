import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { Effect } from "effect"
import { Game } from "arcadekit"
import * as math from "arcadekit/math"
import { Replay } from "arcadekit/replay"
import { Configure, Survey } from "../examples/spatial.ts"

// Playwright evaluates this same function against the browser bundle.
function poses({ Vec3, Quat, Mat4 } = globalThis.survey) {
  return Array.from({ length: 1000 }, (_, i) => {
    const start = Quat.fromEuler(Vec3.make(i / 15, -i / 8, (i - 12) / 19))
    const end = Quat.fromAxisAngle(Vec3.make(3, 8, i), i / 34)
    return Mat4.compose(Vec3.normalize(Vec3.make(i, -1, 0.01)), Quat.slerp(start, end, 0.33))
  })
}

const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const session = yield* Game.open(Game.fromScene(Survey), {})
  const recorder = yield* Replay.record(session, { checkpointInterval: 25 })
  for (let i = 0; i < 100; i++) {
    if (i === 50) yield* session.send(new Configure({ paused: false, mode: "bvh", radius: 220 }))
    yield* session.step({ drag: true, x: i * 0.02 - 1, y: Math.cos(i / 10) })
  }
  return { json: Replay.encode(yield* recorder.stop), checkpoint: yield* session.checkpoint }
})))

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { Game } from "arcadekit"
      import { Replay } from "arcadekit/replay"
      import { Survey } from "./examples/spatial.ts"
      export { Vec3, Quat, Mat4 } from "arcadekit/math"
      export const verify = json => Effect.runPromise(Effect.gen(function*() {
        const tape = yield* Replay.decode(json)
        const result = yield* Replay.verify(Game.fromScene(Survey), tape)
        return result.checkpoint
      }))`,
    resolveDir: process.cwd()
  },
  bundle: true, globalName: "survey", write: false
})

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 900 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(poses), poses(math))
  assert.equal(await page.evaluate(json => survey.verify(json), run.json), run.checkpoint)
  await page.setContent(await readFile("dist/spatial.html", "utf8"))
  await page.locator("#pause").click()
  await page.getByRole("button", { name: "Resume" }).waitFor()
  const canvas = page.locator("canvas")
  const read = () => page.evaluate(() => ["count", "near"].map(id => document.getElementById(id).textContent))
  await canvas.click({ position: { x: 153, y: 163 } })
  await page.waitForFunction(() => document.querySelector("#count").textContent === "12")
  const before = await read()
  await page.locator("#bvh").click()
  await page.locator('#bvh[aria-pressed="true"]').waitFor()
  assert.deepEqual(await read(), before)
  await page.locator("#radius").press("Home")
  await page.waitForFunction(() => document.querySelector("#range").textContent === "25")
  assert.deepEqual(await read(), ["0", "—"])
  await page.setViewportSize({ width: 390, height: 680 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  await page.locator("#grid").click()
  await page.locator('#grid[aria-pressed="true"]').waitFor()
  assert.deepEqual(await read(), ["0", "—"])
  await page.locator("#pause").click()
  await page.getByRole("button", { name: "Pause" }).waitFor()
  assert.deepEqual(errors, [])
  console.log("100 ticks and 1,000 3D poses matched Node to Chromium. Orbit Survey passed index changes, pause, radius and resize.")
} finally {
  await browser.close()
}
