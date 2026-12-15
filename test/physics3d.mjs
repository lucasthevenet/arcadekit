import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Rapier3D } from "arcadekit/physics3d"
import { Replay } from "arcadekit/replay"
import { count, dominoes, Push, settings } from "../examples/dominoes.ts"

const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const { scene } = yield* dominoes
  const match = yield* Game.open(Game.fromScene(scene), {})
  const recorder = yield* Replay.record(match, { checkpointInterval: 60 })
  yield* match.send(new Push())
  for (let i = 0; i < 300; i++) yield* match.step()
  return {
    json: Replay.encode(yield* recorder.stop), checkpoint: yield* match.checkpoint,
    fallen: yield* match.read(s => s.model.fallen)
  }
})).pipe(Effect.provide(Rapier3D.layer(settings))))

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { Game } from "arcadekit"
      import { Rapier3D } from "arcadekit/physics3d"
      import { Replay } from "arcadekit/replay"
      import { dominoes, settings } from "./examples/dominoes.ts"
      export const verify = json => Effect.runPromise(Effect.gen(function*() {
        const { scene } = yield* dominoes
        const tape = yield* Replay.decode(json)
        const result = yield* Replay.verify(Game.fromScene(scene), tape)
        return result.checkpoint
      }).pipe(Effect.provide(Rapier3D.layer(settings))))`,
    resolveDir: process.cwd()
  },
  bundle: true, globalName: "checks", write: false, metafile: true
})
assert.equal(run.fallen, count, "the tabletop chain should have finished")
assert.ok(!Object.keys(bundle.metafile.inputs).some(path => /rapier2d|node_modules\/three\//.test(path)))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
})
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 880 } })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const checkpoint = await page.evaluate(json => checks.verify(json), run.json)
  assert.ok(checkpoint === run.checkpoint, "final physics checkpoint differs from Node")
  await page.setContent(await readFile("dist/dominoes.html", "utf8"))
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole("button", { name })
  await button("Push first tile").click()
  await page.waitForFunction(() => Number(document.querySelector("#fallen").textContent) > 0)
  assert.ok(Number(await page.locator("#hits").textContent()) > 0)
  await button("Top view").click()
  await button("Side view").waitFor()
  await page.keyboard.press("r")
  await button("Push first tile").waitFor()
  assert.equal(await page.locator("#fallen").textContent(), "0")
  await page.keyboard.press("Space")
  await button("Running…").waitFor()
  await page.setViewportSize({ width: 390, height: 700 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  await button("Reset").click()
  await button("Push first tile").waitFor()
  await page.locator("canvas").click()
  await button("Running…").waitFor()
  assert.deepEqual(errors, [])
  console.log("300 Rapier 3D ticks matched Node to Chromium. Domino Run passed push, reset, camera and mobile checks.")
} finally {
  await browser.close()
}
