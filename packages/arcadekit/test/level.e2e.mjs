import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Replay } from "arcadekit/replay"
import { AlpineGame, Controls, Line, packed, sections } from "./fixtures/level/level.ts"
import { sources } from "./fixtures/level/level-sources.mjs"

test("Alpine Post restores streamed maps and matches 1840 ticks", async ({ browser }) => {
  // Cross every boundary twice, with a store that forgets the maps it has loaded.
  const run = await Effect.runPromise(Effect.gen(function*() {
    const game = yield* Session.run(AlpineGame, { record: true, checkpointInterval: 40, policies: [Line.load(AlpineGame)] })
    const checkpoints = []
    const look = () => game.read(route => Effect.all({ x: route.train.x, sections: route.sections, collected: route.collected }))
    for (let tick = 1; tick <= 1840; tick++) {
      if (tick === 1 || tick === 930) game.press("0", tick === 1 ? Controls.East : Controls.West)
      yield* game.tick()
      if (tick === 65) assert.deepEqual(look().sections, ["1", "2"])
      if (tick >= 910) assert.deepEqual(look().collected, sections)
      if ([65, 865, 1840].includes(tick)) checkpoints.push(game.checkpoint())
    }
    assert.equal(look().x, 110)
    assert.deepEqual(look().sections, ["1"])
    assert.equal((yield* Asset.stats).leases, 0)
    return { json: Replay.encode(game.recording()), checkpoints }
  }).pipe(Effect.scoped, Effect.provide(Asset.layer({ maxEntries: 1, ...packed(sources) }))))

  // The playback has no Tiled files and no asset store.
  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Replay } from "arcadekit/replay"
        import { AlpineGame } from "./packages/arcadekit/test/fixtures/level/level.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const seen = []
          for (const at of [65, 865]) seen.push((yield* Replay.run(AlpineGame, tape, { at, seek: true })).checkpoint)
          const end = yield* Replay.run(AlpineGame, tape)
          if (end.diverged.length > 0) throw new Error("Diverged at " + end.diverged.join(", "))
          return [...seen, end.checkpoint]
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
    assert.equal(await page.locator(".track .active").count(), 1)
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
