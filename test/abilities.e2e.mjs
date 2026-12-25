import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Keeper, SkybloomGame } from "./fixtures/abilities/abilities.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

const keeper = Player.Id.make("0")
const read = game => game.read(sky => sky.garden)

/** A whole garden in Node: two trees grown, one beam cancelled, and Bloom refusing to be interrupted. */
const record = Effect.gen(function*() {
  const game = yield* Session.run(Session.local(SkybloomGame, { seats: 1 }), { record: true })
  const rain = target => Keeper.Cast({ request: { _tag: "Rain", target } })
  const beam = target => Keeper.Cast({ request: { _tag: "Sunbeam", target } })
  const timeline = {
    1: rain(0), 2: rain(1), 37: beam(0), 81: Keeper.Cancel, 84: beam(0),
    178: rain(1), 214: beam(1), 307: rain(2), 343: beam(2),
    436: Keeper.Cast({ request: { _tag: "Bloom" } }), 450: Keeper.Cancel
  }
  const rejected = []
  let seen = 0
  for (let tick = 1; tick <= 520; tick++) {
    if (timeline[tick]) game.press(keeper, timeline[tick])
    yield* game.tick()
    for (const fact of game.heard.slice(seen)) {
      if (fact.tag === "Blocked") rejected.push([tick, fact.message.reason._tag])
    }
    seen = game.heard.length
    const model = read(game)
    // Light tracks growth until Bloom spends it.
    const spent = model.bloomedAt !== null || model.spells.active?.request._tag === "Bloom"
    const grown = model.trees.reduce((total, tree) => total + tree.growth, 0)
    assert.equal(grown, model.spells.resources.light + (spent ? 9 : 0))
    if (tick === 81) {
      assert.equal(model.spells.active, null)
      assert.equal(model.trees[0].growth, 1)
    }
    if (tick === 168) assert.equal(model.spells.resources.light, 3)
    if (tick === 427) assert.equal(model.spells.resources.light, 9)
    if (tick === 436) assert.equal(model.spells.resources.light, 0)
  }
  assert.deepEqual(rejected, [[2, "Cooldown"], [450, "Uninterruptible"]])
  assert.equal(read(game).bloomedAt, 508)
  return Replay.encode(game.recording())
})

browserTest("abilities", async open => {
  const page = await open(1180)
  await page.locator("#Rain:enabled").waitFor()
  await checkSessionReplay(page, "abilities", "SkybloomGame", record, 145)

  const light = (at, n) =>
    at.waitForFunction(value => document.getElementById("light").textContent === String(value), n)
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
  await phone.locator("#Rain:enabled").waitFor()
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
    assert.ok(
      await phone.evaluate(() =>
        document.body.scrollWidth <= innerWidth &&
        [...document.querySelectorAll("button")].every(b => b.scrollWidth <= b.clientWidth)),
      "Layout at " + width
    )
  }
})
