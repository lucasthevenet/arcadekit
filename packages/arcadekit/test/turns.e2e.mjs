import { strict as assert } from "node:assert"
import { Effect, Option } from "effect"
import { Input } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { Choose, DefaultKeys, fruit, Keys, ParlorView, Table } from "./fixtures/turns/turns.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

/** The six choices the page makes, as the keys the page presses and the fruit each one stands for. */
const win = "333123"

/** Play the same draft headless, and answer with the recording of the session the tree opened. */
const record = Effect.gen(function*() {
  const story = yield* Story.run(ParlorView).pipe(Effect.provide(Input.layer(DefaultKeys)))
  yield* story.tick()
  for (const [at, digit] of [...win].entries()) {
    yield* story.tell(0, new Choose({ decision: fruit[Number(digit) - 1] }))
    // The harvest screen that choice may have opened closes again.
    if (at < win.length - 1) yield* story.press(0, Keys.Next)
  }
  const draft = yield* story.look(Table, table => table.match.read(orchard => orchard.draft))
  assert.deepEqual(Option.getOrThrow(draft).scores, { Fox: 13, Hare: 12 })
  const taken = yield* story.look(Table, table => table.match.recording)
  return Replay.encode(Option.getOrThrow(taken))
})

browserTest("turns", async open => {
  const page = await open()
  await page.locator("#prompt", { hasText: "Which fruit will be left?" }).waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), "Horizontal overflow")
  await checkSessionReplay(page, "turns", "OrchardGame", record, 4)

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
