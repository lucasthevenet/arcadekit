import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Region } from "arcadekit/level"
import { Replay } from "arcadekit/replay"
import { Alpine, catalog, Drive, letters, Ready, request, sections, stations } from "../examples/level.ts"
import { sources } from "../examples/level-sources.mjs"

test("Alpine Post restores streamed maps and matches 1840 ticks", async ({ browser }) => {
  // Cross every boundary twice. Evict old maps and restore pending changes during replay.
  const run = await Effect.runPromise(Effect.gen(function*() {
    const session = yield* Session.open(Simulation.fromScene(Alpine), {})
    const recorder = yield* Replay.record(session, { checkpointInterval: 40 })
    const maps = catalog(sources)
    const checkpoints = []
    let model = yield* session.read(s => s.model)
    for (let tick = 1; tick <= 1840; tick++) {
      const { enter, leave } = request(model)
      if (enter.length || leave.length) {
        const chunks = yield* Effect.scoped(Region.load(maps, enter))
        yield* session.send(new Ready({ chunks }))
      }
      if (tick === 1 || tick === 930) yield* session.send(new Drive({ direction: tick === 1 ? 1 : -1 }))
      const { state } = yield* session.step()
      model = state.model
      assert.equal(state.world.rows(stations).length, model.regions.active.length)
      if (tick === 40) assert.equal(model.regions.pending[0].enter[0].id, "2")
      if (tick === 65) assert.deepEqual(model.regions.active.map(c => c.id), ["1", "2"])
      if (tick >= 910) {
        assert.deepEqual(model.collected, sections)
        assert.equal(state.world.rows(letters).length, 0)
      }
      if ([65, 865, 1840].includes(tick)) checkpoints.push(yield* session.checkpoint)
    }
    assert.equal(model.x, 110)
    assert.deepEqual(model.regions.active.map(c => c.id), ["1"])
    assert.equal((yield* Asset.stats).leases, 0)
    return { json: Replay.encode(yield* recorder.stop), checkpoints }
  }).pipe(Effect.scoped, Effect.provide(Asset.layer({ maxEntries: 2 }))))

  // The playback bundle has no Tiled files, asset store or loader loop.
  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Simulation, Session } from "arcadekit"
        import { Replay } from "arcadekit/replay"
        import { Alpine } from "./examples/level.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const game = Simulation.fromScene(Alpine)
          const first = yield* Replay.seek(game, tape, 65)
          const last = yield* Replay.seek(game, tape, 865)
          const end = yield* Replay.verify(game, tape)
          return [first.checkpoint, last.checkpoint, end.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "alpine", write: false
  })
  const replay = await browser.newPage()
  await replay.addScriptTag({ content: bundle.outputFiles[0].text })
  await replay.evaluate(() => { window.fetch = () => { throw new Error("Unexpected fetch") } })
  assert.deepEqual(await replay.evaluate(json => alpine.verify(json), run.json), run.checkpoints)
  await replay.close()

  const html = await buildExample("level")
  const errors = []
  const open = async (width, hasTouch = false) => {
    const page = await browser.newPage({ viewport: { width, height: 760 }, hasTouch })
    page.setDefaultTimeout(6000)
    page.on("pageerror", error => errors.push(error.message))
    page.on("request", r => { if (!r.url().startsWith("data:")) errors.push(r.url()) })
    await page.setContent(html)
    await page.locator("#zone1.active").waitFor()
    const wait = (id, text) => page.waitForFunction(([id, text]) => document.getElementById(id).textContent === text, [id, text])
    return { page, wait }
  }
  const { page, wait } = await open(1160)
  const before = await page.locator("#marker").getAttribute("style")
  for (const [key, scale] of [["Home", "75%"], ["End", "130%"]]) {
    await page.locator("#zoom").press(key)
    await wait("scale", scale)
    assert.equal(await page.locator("#marker").getAttribute("style"), before)
    assert.equal(await page.locator(".track .active, .track .queued").count(), 1)
  }
  const canvas = page.locator("canvas")
  await page.locator("#east").click()
  await wait("count", "1")
  await canvas.press("Space")
  await page.locator("#stop[aria-pressed=true]").waitFor()
  await canvas.press("ArrowRight")
  await wait("location", "Section 2 of 5")
  await page.locator("#west").click()
  await wait("location", "Section 1 of 5")
  await page.locator("#reset").click()
  await wait("count", "0")
  await page.locator("#stop[aria-pressed=true]").waitFor()
  await page.locator("#zone1.active").waitFor()
  assert.equal(await page.locator("#zoom").inputValue(), "130")
  await page.close()

  const phone = await open(390, true)
  await phone.page.locator("#east").tap()
  await phone.wait("count", "1")
  await phone.page.locator("#stop").tap()
  await phone.page.locator("#stop[aria-pressed=true]").waitFor()
  for (const width of [320, 390, 760, 768, 870, 900]) {
    await phone.page.setViewportSize({ width, height: 740 })
    assert.ok(await phone.page.evaluate(() => document.body.scrollWidth <= innerWidth), "Layout at " + width)
  }
  assert.deepEqual(errors, [])
})
