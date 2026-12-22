import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { Go, Keys, Night, NightView, Paint, period, rounds, Sky, Starfall } from "../examples/timers/timers.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

/** A whole night in Node, repainted now and then, as the frames one session recorded. */
const record = Effect.gen(function*() {
  const story = yield* Story.run(NightView, { actions: [Keys], roster: [Player.Id.make("P")] })
  yield* story.send(Night, new Go())
  yield* story.tick(2)
  for (let i = 0; i < rounds * period; i++) {
    if (i % 8 === 0) yield* story.send(Sky, new Paint())
    yield* story.tick(1)
  }
  assert.equal((yield* story.model(Starfall))?.finished, true)
  const taken = yield* story.recording(Starfall)
  assert.ok(taken, "the night recorded nothing")
  return Replay.encodeSession(taken)
})

browserTest("timers", async open => {
  const page = await open(390, true)
  await checkSessionReplay(page, "timers", "StarfallLogic", record, 75)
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
