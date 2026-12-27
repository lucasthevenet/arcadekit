import { strict as assert } from "node:assert"
import { Effect, Option } from "effect"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { Bench, Brew, Deliver, Gather, Hands, Moonbrew, Satchel, WorkshopView, orders, sequence } from "./fixtures/inventory/inventory.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

/** A whole shift at the bench in Node, as the frames the shop recorded. */
const record = Effect.gen(function*() {
  const story = yield* Story.run(WorkshopView)
  const stock = story.look(Moonbrew, shop => shop.stock)
  const touch = slot => story.click(Bench, bench => bench.touch(slot))
  const press = button => story.press(0, button)
  const tell = message => story.tell(0, message)
  /** Each argument is one control of the page, clicked while the last click is still on its way. */
  const act = Effect.fnUntraced(function*(...clicks) {
    yield* Effect.all(clicks)
    yield* story.tick(3)
    // Each order is paid at most once.
    const now = yield* stock
    for (const id of sequence) {
      assert.ok(Satchel.count(now.bag, id) + Satchel.count(now.delivered, id) <= orders[id].batches)
    }
  })
  const bag = Effect.map(stock, now => now.bag)
  const note = Effect.map(story.look(Bench, bench => bench.hands), hands => hands.note)

  yield* act(touch(0))
  yield* act(press(Hands.Split))
  yield* act(touch(7))
  assert.equal((yield* bag).slots[7]?.quantity, 1, "one Moonleaf was split into the last slot")
  yield* act(touch(7))
  yield* act(press(Hands.Return))
  assert.equal((yield* bag).slots[7], null)

  // Asking twice: the second ask is refused, and the bench says so.
  yield* act(tell(new Brew({ recipe: "Rose" })), tell(new Brew({ recipe: "Rose" })))
  assert.equal(yield* note, "You already brewed that order.")
  yield* act(tell(new Deliver({ recipe: "Rose" })), tell(new Deliver({ recipe: "Rose" })))
  assert.equal(yield* note, "Gather 1 more Rose")

  yield* act(tell(new Brew({ recipe: "Dew" })))
  assert.equal(yield* note, "Gather 2 more Moonleaf")
  for (let i = 0; i < 2; i++) yield* act(tell(new Gather({ item: "Moonleaf" })))
  yield* act(tell(new Brew({ recipe: "Dew" })), tell(new Deliver({ recipe: "Dew" })))
  for (const item of ["Starcap", "Sunberry", "Starcap", "Sunberry"]) yield* act(tell(new Gather({ item })))
  yield* act(tell(new Brew({ recipe: "Dusk" })), tell(new Deliver({ recipe: "Dusk" })))

  const end = yield* stock
  assert.equal(end.delivered.slots.filter(Boolean).length, 3, "every order was delivered")
  const taken = yield* story.look(Bench, bench => bench.match.recording)
  assert.ok(Option.isSome(taken), "the shift recorded nothing")
  return Replay.encode(taken.value)
})

browserTest("inventory", async open => {
  const page = await open(1180)
  await checkSessionReplay(page, "inventory", "MoonbrewGame", record, 7)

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
