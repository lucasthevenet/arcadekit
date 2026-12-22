import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Replay } from "arcadekit/replay"
import { count, dominoes, Push, settings } from "../examples/dominoes/dominoes.ts"

test("the domino chain matches 300 Rapier ticks and renders in Three", async ({ browser }) => {
  const run = await Effect.runPromise(Effect.gen(function*() {
    const { DominoRun, DominoRunLogic } = yield* dominoes
    const match = Session.run(Session.local(DominoRunLogic), { record: true, checkpointInterval: 60 })
    match.send("0", DominoRun.name, new Push())
    for (let i = 0; i < 300; i++) yield* match.tick()
    return {
      json: Replay.encodeSession(match.recording()), checkpoint: match.checkpoint(),
      fallen: match.model(DominoRun).fallen
    }
  }).pipe(Effect.provide(Rapier3D.layer(settings))))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Session } from "arcadekit"
        import { Rapier3D } from "@arcadekit/rapier/3d"
        import { Replay } from "arcadekit/replay"
        import { dominoes, settings } from "./examples/dominoes/dominoes.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const { DominoRunLogic } = yield* dominoes
          const tape = yield* Replay.decodeSession(json)
          const result = yield* Replay.run(DominoRunLogic, tape)
          if (result.diverged.length > 0) throw new Error("Diverged at " + result.diverged.join())
          return result.checkpoint
        }).pipe(Effect.provide(Rapier3D.layer(settings))))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "checks", write: false, metafile: true
  })
  assert.equal(run.fallen, count, "the tabletop chain should have finished")
  assert.ok(!Object.keys(bundle.metafile.inputs).some(path => /rapier2d|node_modules\/three\//.test(path)))
  const modules = Object.values(bundle.metafile.outputs).flatMap(output => Object.keys(output.inputs))
  assert.ok(!modules.some(path => /\/dist\/(?:browser|ui)\//.test(path)), "headless replay bundles no UI")
  const page = await browser.newPage({ viewport: { width: 1160, height: 880 } })
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const checkpoint = await page.evaluate(json => checks.verify(json), run.json)
  assert.ok(checkpoint === run.checkpoint, "final physics checkpoint differs from Node")
  await page.setContent(await buildExample("dominoes"))
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole("button", { name })
  const checkLayout = async () => {
    assert.equal(await page.locator("#ui canvas").count(), 1)
    const header = await page.locator("#ui header").boundingBox()
    const board = await page.locator("canvas").boundingBox()
    assert.ok(header.y + header.height <= board.y, "the controls belong above the board")
    const timer = await page.locator("#time").boundingBox()
    assert.ok(timer.y >= board.y && timer.y + timer.height <= board.y + board.height)
    assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, timer), "CANVAS")
    assert.doesNotMatch(await page.locator("#ui").textContent(), /Loading/)
  }
  await button("Push first tile").waitFor()
  await checkLayout()
  await button("Push first tile").click()
  await page.waitForFunction(() => Number(document.querySelector("#fallen").textContent) > 0)
  assert.ok(Number(await page.locator("#hits").textContent()) > 0)
  assert.equal(await page.locator("#total").textContent(), String(count))
  assert.ok(await page.locator("#push").isDisabled())
  assert.ok(Number(await page.locator("#time").textContent()) > 0)
  assert.ok(await page.locator("#progress").evaluate(el => parseFloat(el.style.width) > 0))
  const board = await page.locator("canvas").elementHandle()
  await button("Top view").click()
  await button("Side view").waitFor()
  assert.ok(await board.evaluate(canvas => canvas === document.activeElement))
  await page.keyboard.press("r")
  await button("Push first tile").waitFor()
  assert.equal(await page.locator("#fallen").textContent(), "0")
  assert.equal(await page.locator("#time").textContent(), "0.00")
  assert.equal(await page.locator("#hits").textContent(), "0")
  assert.equal(await page.locator("#angle").textContent(), "Side view")
  await page.keyboard.press("Space")
  await button("Running…").waitFor()
  await page.setViewportSize({ width: 390, height: 700 })
  await checkLayout()
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
  await button("Reset").click()
  await button("Push first tile").waitFor()
  await page.locator("canvas").click()
  await button("Running…").waitFor()
  assert.ok(await board.evaluate(canvas => canvas === document.querySelector("canvas")))
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")))
  await page.waitForFunction(() => !document.querySelector("#ui button"))
  assert.equal(await page.locator("canvas").count(), 0)
  assert.deepEqual(errors, [])
})
