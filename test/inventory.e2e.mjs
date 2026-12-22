import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import {
  Bench, BenchView, Brew, Deliver, Moonbrew, Pluck, Return, Split, Touch
} from "../examples/inventory/inventory.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

/** A whole shift at the bench in Node, as the frames the shop recorded. */
const record = Effect.gen(function*() {
  const story = yield* Story.run(BenchView, { roster: [Player.Id.make("first")] })
  const bench = message => Effect.andThen(story.send(Bench, message), story.tick(3))
  const shop = (...messages) =>
    Effect.andThen(Effect.forEach(messages, message => story.send(Moonbrew, message)), story.tick(3))
  const bag = Effect.map(story.model(Moonbrew), game => game.bag)
  const note = Effect.map(story.model(Bench), seen => seen.note)

  yield* bench(new Touch({ slot: 0 }))
  yield* bench(new Split())
  yield* bench(new Touch({ slot: 7 }))
  assert.equal((yield* bag).slots[7]?.quantity, 1, "one Moonleaf was split into the last slot")
  yield* bench(new Touch({ slot: 7 }))
  yield* bench(new Return())
  assert.equal((yield* bag).slots[7], null)

  // Asking twice in one tick: the second ask is refused, and the bench says so.
  yield* shop(new Brew({ recipe: "Rose" }), new Brew({ recipe: "Rose" }))
  assert.equal(yield* note, "You already brewed that order.")
  yield* shop(new Deliver({ recipe: "Rose" }), new Deliver({ recipe: "Rose" }))
  assert.equal(yield* note, "Gather 1 more Rose")

  yield* shop(new Brew({ recipe: "Dew" }))
  assert.equal(yield* note, "Gather 2 more Moonleaf")
  for (let i = 0; i < 2; i++) yield* bench(new Pluck({ item: "Moonleaf" }))
  yield* shop(new Brew({ recipe: "Dew" }), new Deliver({ recipe: "Dew" }))
  for (const item of ["Starcap", "Sunberry", "Starcap", "Sunberry"]) yield* bench(new Pluck({ item }))
  yield* shop(new Brew({ recipe: "Dusk" }), new Deliver({ recipe: "Dusk" }))

  const end = yield* story.model(Moonbrew)
  assert.equal(end.delivered.slots.filter(Boolean).length, 3, "every order was delivered")
  const taken = yield* story.recording(Moonbrew)
  assert.ok(taken, "the shift recorded nothing")
  return Replay.encodeSession(taken)
})

browserTest("inventory", async open => {
  const page = await open(1180)
  await checkSessionReplay(page, "inventory", "MoonbrewLogic", record, 7)

  const press = (id, touch = false) => touch ? page.locator("#" + id).tap() : page.locator("#" + id).click()
  const until = (id, attribute, pattern) =>
    page.waitForFunction(([at, of, re]) => {
      const found = document.getElementById(at)
      const value = of === "text" ? found?.innerText : found?.getAttribute(of)
      return value !== undefined && value !== null && new RegExp(re).test(value)
    }, [id, attribute, pattern.source])

  await press("slot-0")
  await until("slot-0", "aria-pressed", /true/)
  await press("split")
  await press("slot-1")
  await until("feedback", "text", /empty or matching/)
  // The refusal left the stack in hand, so the next slot still receives it.
  await press("slot-7")
  await until("slot-7", "aria-label", /Moonleaf ×1/)
  await press("slot-7")
  await press("return")
  await until("slot-7", "aria-label", /Empty/)
  await press("reset")
  await until("slot-7", "aria-label", /Empty/)
  await press("order-Dusk")
  await until("action", "text", /Starcap/)
  assert.ok(await page.locator("#action").isDisabled())
  await press("gather-Starcap")
  await until("action", "text", /Brew Dusk Tonic ×2/)
  await press("action")
  await until("action", "text", /Deliver for 40/)
  await press("slot-1")
  await until("slot-1", "aria-pressed", /true/)
  assert.ok(await page.locator("#return").isDisabled())
  await press("split")
  await press("slot-6")
  await until("slot-6", "aria-label", /Dusk Tonic ×1/)
  await press("action")
  await until("coins", "text", /^40$/)
  await until("slot-6", "aria-label", /Empty/)
  await press("reset")
  await until("coins", "text", /^0$/)
  await page.close()

  const phone = await open(390, true)
  const tap = id => phone.locator("#" + id).tap()
  const wait = (id, pattern) =>
    phone.waitForFunction(([at, re]) => new RegExp(re).test(document.getElementById(at).innerText), [id, pattern.source])
  await tap("action")
  await wait("action", /Deliver for 15/)
  await tap("action")
  await wait("progress", /1 \/ 3 filled/)
  await tap("gather-Moonleaf")
  await wait("action", /Brew Crystal Dew/)
  await tap("action")
  await wait("action", /Deliver for 20/)
  await tap("action")
  await wait("progress", /2 \/ 3 filled/)
  for (const item of ["Sunberry", "Starcap", "Starcap", "Sunberry"]) await tap("gather-" + item)
  await wait("action", /Brew Dusk Tonic ×2/)
  await tap("action")
  await wait("action", /Deliver for 40/)
  await tap("action")
  await wait("coins", /^75$/)
  await wait("capacity", /^0 \/ 8 slots$/)
  assert.ok(await phone.locator("#splash").isVisible())
  await tap("again")
  await wait("coins", /^0$/)
  await wait("progress", /0 \/ 3 filled/)
  for (const width of [320, 375, 390, 620, 720, 850, 851, 1001, 1100]) {
    await phone.setViewportSize({ width, height: 844 })
    assert.ok(
      await phone.evaluate(() =>
        document.body.scrollWidth <= innerWidth &&
        [...document.querySelectorAll("button")].every(b => b.scrollWidth <= b.clientWidth)),
      "Layout at " + width
    )
  }
})
