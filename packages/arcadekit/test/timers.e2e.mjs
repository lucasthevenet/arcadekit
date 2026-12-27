import { strict as assert } from "node:assert"
import { Effect, Option } from "effect"
import { Input } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { DefaultKeys, Hand, HandKeys, Keys, NightView, period, rounds, Run, Sky } from "./fixtures/timers/timers.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

/** A whole night in Node, repainted now and then, as the frames one session recorded. */
const record = Effect.gen(function*() {
  const story = yield* Story.run(NightView).pipe(Effect.provide(Input.layer(DefaultKeys, HandKeys)))
  yield* story.press(0, Keys.Go)
  for (let i = 0; i < rounds * period; i++) {
    if (i % 8 === 0) yield* story.click(Sky, Hand.Paint)
    yield* story.tick()
  }
  assert.equal((yield* story.read(night => night.seen))?.finished, true)
  const taken = Option.getOrThrow(yield* story.look(Run, run => run.match.recording))
  return Replay.encode(taken)
})

browserTest("timers", async open => {
  const page = await open(390, true)
  await checkSessionReplay(page, "timers", "StarfallGame", record, 75)
  await page.tap("#go")
  await page.waitForSelector(".lit")
  await page.tap(".lit")
  await page.waitForFunction(() => document.getElementById("score").textContent === "1")
  await page.tap("#sky")
  await page.waitForFunction(() => document.querySelector(".night").dataset.sky !== "0")
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => document.getElementById("title").textContent === "Paused")
  // Pausing does not end the run: the same session resumes with the star it had caught.
  assert.equal(await page.innerText("#go"), "Resume")
  assert.equal(await page.innerText("#score"), "1")
  await page.tap("#go")
  await page.waitForSelector(".lit")
  const key = await page.innerText(".lit kbd")
  await page.keyboard.press(key.toLowerCase())
  await page.waitForFunction(() => document.getElementById("score").textContent === "2")
})
