import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Cast, Cancel, Skybloom } from "../examples/abilities.ts"

test("Skybloom casts, cooldowns and replay agree across runtimes", async ({ browser }) => {
  const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const game = yield* Session.open(Simulation.fromScene(Skybloom), {})
    const recorder = yield* Replay.record(game, { checkpointInterval: 40 })
    const rain = target => new Cast({ request: { _tag: "Rain", target } })
    const beam = target => new Cast({ request: { _tag: "Sunbeam", target } })
    const timeline = {
      1: rain(0), 2: rain(1), 37: beam(0), 81: new Cancel(), 84: beam(0),
      178: rain(1), 214: beam(1), 307: rain(2), 343: beam(2),
      436: new Cast({ request: { _tag: "Bloom" } }), 450: new Cancel()
    }
    const checkpoints = []
    const rejected = []
    for (let tick = 1; tick <= 520; tick++) {
      if (timeline[tick]) yield* game.send(timeline[tick])
      const { state: { model }, receipts } = yield* game.step()
      if (receipts[0]?._tag === "Rejected") rejected.push([tick, receipts[0].reason.reason._tag])
      if (tick === 81) {
        assert.equal(model.spells.active, null)
        assert.equal(model.trees[0].growth, 1)
      }
      if (tick === 168) assert.equal(model.spells.resources.light, 3)
      if (tick === 427) assert.equal(model.spells.resources.light, 9)
      if (tick === 436) assert.equal(model.spells.resources.light, 0)
      if ([145, 487, 520].includes(tick)) checkpoints.push(yield* game.checkpoint)
    }
    assert.deepEqual(rejected, [[2, "Cooldown"], [450, "Uninterruptible"]])
    assert.equal(yield* game.read(s => s.model.bloomedAt), 508)
    return { json: Replay.encode(yield* recorder.stop), checkpoints }
  })))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Simulation, Session } from "arcadekit"
        import { Replay } from "arcadekit/replay"
        import { Skybloom } from "./examples/abilities.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const game = Simulation.fromScene(Skybloom)
          const beam = yield* Replay.seek(game, tape, 145)
          const bloom = yield* Replay.seek(game, tape, 487)
          const end = yield* Replay.verify(game, tape)
          return [beam.checkpoint, bloom.checkpoint, end.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "skybloom", write: false
  })

  const html = await buildExample("abilities")
  const errors = []
  const open = async (width, hasTouch = false) => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch })
    page.setDefaultTimeout(7000)
    page.on("pageerror", e => errors.push(e.message))
    page.on("request", r => errors.push(r.url()))
    await page.setContent(html)
    await page.locator("#Rain:enabled").waitFor()
    return page
  }
  const light = (page, n) => page.waitForFunction(value =>
    document.getElementById("light").textContent === String(value), n)
  const page = await open(1180)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => skybloom.verify(json), run.json), run.checkpoints)
  await page.locator("#island1").click()
  await page.locator('#island1[aria-pressed="true"]').waitFor()
  await page.keyboard.press("1")
  await page.locator('#island1[aria-label*="watered"]').waitFor()
  await page.locator("#Sunbeam").click()
  await page.locator("#cancel:visible").waitFor()
  await page.keyboard.press("ArrowRight")
  await page.locator('#island2[aria-pressed="true"]').waitFor()
  await light(page, 1)
  await page.keyboard.press("Escape")
  await page.locator("#cancel").waitFor({ state: "hidden" })
  assert.match(await page.locator("#island1").getAttribute("aria-label"), /growth 1/)
  assert.match(await page.locator("#island2").getAttribute("aria-label"), /dry/)
  await page.locator("#reset").click()
  await light(page, 0)
  await page.locator('#island0[aria-pressed="true"]').waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("#island0").waitFor({ state: "detached" })
  await page.keyboard.press("1")
  await page.close()

  const phone = await open(390, true)
  const tap = id => phone.locator("#" + id).tap()
  for (const n of [3, 6, 9]) {
    await tap("Rain")
    await tap("Sunbeam")
    await light(phone, n)
  }
  await tap("Bloom")
  await light(phone, 0)
  assert.ok(await phone.locator("#cancel").isHidden())
  await tap("again")
  await phone.locator("#Rain:enabled").waitFor()
  assert.ok(await phone.locator("#Bloom").isDisabled())
  for (const width of [320, 390, 680, 681, 850, 851, 1080]) {
    await phone.setViewportSize({ width, height: 844 })
    assert.ok(await phone.evaluate(() => document.body.scrollWidth <= innerWidth &&
      [...document.querySelectorAll("button")].every(b => b.scrollWidth <= b.clientWidth)), "Layout at " + width)
  }
  assert.deepEqual(errors, [])
})
