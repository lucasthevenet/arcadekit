import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Brew, Deliver, Gather, Moonbrew, Move, ReturnItem, coins } from "../examples/inventory.ts"

const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const game = yield* Game.open(Game.fromScene(Moonbrew), {})
  const recorder = yield* Replay.record(game, { checkpointInterval: 4 })
  const gather = item => new Gather({ item })
  const brew = recipe => new Brew({ recipe })
  const deliver = recipe => new Deliver({ recipe })
  const actions = [
    new Move({ from: 0, to: 7, one: true }),
    new ReturnItem({ slot: 7 }),
    brew("Rose"), brew("Rose"), deliver("Rose"), deliver("Rose"),
    brew("Dew"), gather("Moonleaf"), gather("Moonleaf"), brew("Dew"), deliver("Dew"),
    gather("Starcap"), gather("Sunberry"), gather("Starcap"), gather("Sunberry"),
    brew("Dusk"), deliver("Dusk")
  ]
  const checkpoints = []
  const rejected = []
  for (const action of actions) {
    yield* game.send(action)
    const { state, receipts } = yield* game.step()
    if (receipts[0]._tag === "Rejected") rejected.push(receipts[0].reason._tag)
    if ([3, 7, actions.length].includes(state.tick)) checkpoints.push(yield* game.checkpoint)
  }
  assert.deepEqual(rejected, ["AlreadyBrewed", "Blocked", "Blocked"])
  assert.equal(yield* game.read(s => coins(s.model)), 75)
  return { json: Replay.encode(yield* recorder.stop), checkpoints }
})))

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { Game } from "arcadekit"
      import { Replay } from "arcadekit/replay"
      import { Moonbrew } from "./examples/inventory.ts"
      export const verify = json => Effect.runPromise(Effect.gen(function*() {
        const tape = yield* Replay.decode(json)
        const game = Game.fromScene(Moonbrew)
        const brewed = yield* Replay.seek(game, tape, 3)
        const refused = yield* Replay.seek(game, tape, 7)
        const end = yield* Replay.verify(game, tape)
        return [brewed.checkpoint, refused.checkpoint, end.checkpoint]
      }))`,
    resolveDir: process.cwd()
  },
  bundle: true, globalName: "moonbrew", write: false
})

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const html = await readFile("dist/inventory.html", "utf8")
  const errors = []
  const open = async (width, hasTouch = false) => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch })
    page.setDefaultTimeout(4000)
    page.on("pageerror", e => errors.push(e.message))
    page.on("request", r => errors.push(r.url()))
    await page.setContent(html)
    const press = id => hasTouch ? page.locator("#" + id).tap() : page.locator("#" + id).click()
    const label = id => page.locator("#" + id).getAttribute("aria-label")
    const value = id => page.locator("#" + id).innerText()
    return { page, press, label, value }
  }
  const { page, press, value, label } = await open(1180)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => moonbrew.verify(json), run.json), run.checkpoints)
  await page.locator("#slot-0").press("Enter")
  await press("split")
  await press("slot-1")
  assert.match(await value("feedback"), /empty or matching/)
  await press("slot-7")
  assert.match(await label("slot-7"), /Moonleaf ×1/)
  await press("slot-7")
  await press("return")
  assert.match(await label("slot-7"), /Empty/)
  await press("reset")
  await press("order-Dusk")
  assert.match(await value("action"), /Starcap/)
  assert.ok(await page.locator("#action").isDisabled())
  await press("gather-Starcap")
  await press("action")
  assert.match(await value("action"), /Deliver for 40/)
  await press("slot-1")
  assert.ok(await page.locator("#return").isDisabled())
  await press("split")
  await press("slot-6")
  assert.match(await label("slot-6"), /Dusk Tonic ×1/)
  await press("action")
  assert.equal(await value("coins"), "40")
  assert.match(await label("slot-6"), /Empty/)
  await press("reset")
  assert.equal(await value("coins"), "0")
  await page.close()

  const phone = await open(390, true)
  await phone.press("action")
  assert.match(await phone.value("action"), /Deliver for 15/)
  await phone.press("action")
  assert.equal(await phone.value("progress"), "1 / 3 filled")
  await phone.press("gather-Moonleaf")
  await phone.press("action")
  await phone.press("action")
  for (const item of ["Sunberry", "Starcap", "Starcap", "Sunberry"]) await phone.press("gather-" + item)
  await phone.press("action")
  await phone.press("action")
  assert.equal(await phone.value("coins"), "75")
  assert.equal(await phone.value("capacity"), "0 / 8 slots")
  assert.ok(await phone.page.locator("#splash").isVisible())
  await phone.press("again")
  assert.equal(await phone.value("coins"), "0")
  assert.equal(await phone.value("progress"), "0 / 3 filled")
  for (const width of [320, 375, 390, 620, 720, 850, 851, 1001, 1100]) {
    await phone.page.setViewportSize({ width, height: 844 })
    assert.ok(await phone.page.evaluate(() => document.body.scrollWidth <= innerWidth &&
      [...document.querySelectorAll("button")].every(b => b.scrollWidth <= b.clientWidth)), "Layout at " + width)
  }
  assert.deepEqual(errors, [])
  console.log("Moonbrew matched Node and Chromium replay with two seeks. Split, return, batch crafting, all three touch orders and reset passed.")
} finally {
  await browser.close()
}
