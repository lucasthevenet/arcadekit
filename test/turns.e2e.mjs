import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { fruit, Keys, Next, Orchard, Pick, Table, TableView } from "../examples/turns/turns.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

/** The six choices the page makes, as the keys the page presses and the fruit each one stands for. */
const win = "333123"

/** Play the same draft headless, and answer with the recording of the session the tree opened. */
const record = Effect.gen(function*() {
  const story = yield* Story.run(TableView, { actions: [Keys], roster: [Player.Id.make("0")] })
  yield* story.tick()
  for (const [at, digit] of [...win].entries()) {
    yield* story.send(Table, new Pick({ decision: fruit[Number(digit) - 1] }))
    // A tap reaches the draft two host ticks later, and the harvest screen it may open closes on the tick after.
    yield* story.tick(2)
    if (at < win.length - 1) {
      yield* story.send(Table, new Next())
      yield* story.tick()
    }
  }
  const draft = yield* story.model(Orchard)
  assert.deepEqual(draft?.scores, { Fox: 13, Hare: 12 })
  const taken = yield* story.recording(Orchard)
  assert.ok(taken)
  return Replay.encodeSession(taken)
})

browserTest("turns", async open => {
  const page = await open()
  await page.locator("#prompt", { hasText: "Which fruit will be left?" }).waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), "Horizontal overflow")
  await checkSessionReplay(page, "turns", "OrchardLogic", record, 4)

  // Six choices and two harvest screens, each one waited for rather than timed.
  const beats = [
    ["3", "Pick", 1], ["3", "Harvest", 1], ["Enter", "Predict", 2],
    ["3", "Pick", 2], ["1", "Harvest", 2], ["Enter", "Predict", 3],
    ["2", "Pick", 3], ["3", "Results", 3]
  ]
  for (const [key, phase, round] of beats) {
    await page.keyboard.press(key)
    await page.locator("#phase", { hasText: phase }).waitFor()
    await page.locator("#round", { hasText: "Round " + round }).waitFor()
  }
  assert.equal(await page.innerText("#prompt"), "You win!")
  assert.equal(await page.innerText("#Fox"), "13")
  await page.keyboard.press("r")
  await page.locator("#Fox", { hasText: /^0$/ }).waitFor()

  const phone = await open(320, true)
  await phone.locator("#prompt", { hasText: "Which fruit will be left?" }).waitFor()
  const taps = [
    ["#Plum", "Pick", 1], ["#Plum", "Harvest", 1], ["#next", "Predict", 2],
    ["#Apple", "Pick", 2], ["#Pear", "Harvest", 2], ["#next", "Predict", 3],
    ["#Pear", "Pick", 3], ["#Plum", "Results", 3]
  ]
  for (const [target, phase, round] of taps) {
    await phone.locator(target).waitFor()
    await phone.tap(target)
    await phone.locator("#phase", { hasText: phase }).waitFor()
    await phone.locator("#round", { hasText: "Round " + round }).waitFor()
  }
  assert.equal(await phone.innerText("#prompt"), "A perfect tie!")
  await phone.tap("#next")
  await phone.locator("#phase", { hasText: "Predict" }).waitFor()
})
