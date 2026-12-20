import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Answer, Ferry, Signal } from "../examples/dialogue/dialogue.ts"

test("The Last Ferry preserves dialogue choices across replay and reload", async ({ browser }) => {
  const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const game = yield* Session.open(Ferry, {})
    const recorder = yield* Replay.record(game, { checkpointInterval: 4 })
    const say = (node, turn, choice) => new Answer({ reply: { node, turn, choice } })
    const flash = lamp => new Signal({ lamp })
    const messages = [
      say("welcome", 0, "ask"), say("passengers", 1, null), say("welcome", 0, "help"),
      say("welcome", 2, "help"), flash("A"), say("lights", 3, "bell"), flash("B"), flash("C"),
      say("lights", 3, "bell"), say("chart", 4, "village"), flash("A"), flash("C"), flash("B"), flash("A"),
      say("village", 5, "dock"), say("village", 5, "dock")
    ]
    const checkpoints = [], refusals = []
    for (const message of messages) {
      yield* game.send(message)
      const { state, events } = yield* game.step()
      for (const e of events) {
        if (["RadioBlocked", "QuestBlocked", "WrongSignal", "WaitForOrders"].includes(e._tag)) {
          refusals.push(e.reason?._tag ?? e._tag)
        }
      }
      if ([5, 13, messages.length].includes(state.tick)) checkpoints.push(yield* game.checkpoint)
    }
    assert.deepEqual(refusals, ["Stale", "Unavailable", "WrongSignal", "Stale"])
    assert.equal(yield* game.read(s => s.model.badges), 2)
    return { json: Replay.encode(yield* recorder.stop), checkpoints }
  })))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Session } from "arcadekit"
        import { Replay } from "arcadekit/replay"
        import { Ferry } from "./examples/dialogue/dialogue.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const game = Ferry
          const lights = yield* Replay.seek(game, tape, 5)
          const crossing = yield* Replay.seek(game, tape, 13)
          const end = yield* Replay.verify(game, tape)
          return [lights.checkpoint, crossing.checkpoint, end.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "ferry", write: false
  })

  const html = await buildExample("dialogue")
  const errors = []
  const open = async (width, hasTouch = false) => {
    const page = await browser.newPage({
      viewport: { width, height: 844 }, hasTouch, reducedMotion: hasTouch ? "reduce" : "no-preference"
    })
    page.setDefaultTimeout(4000)
    page.on("pageerror", e => errors.push(e.message))
    page.on("request", r => errors.push(r.url()))
    await page.setContent(html)
    return page
  }
  const page = await open(1180)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => ferry.verify(json), run.json), run.checkpoints)
  const key = k => page.keyboard.press(k)
  assert.ok(await page.locator("#A").isDisabled())
  await key("2")
  assert.match(await page.locator("#line").innerText(), /ducklings/)
  await key("1")
  assert.equal(await page.locator("#ask").count(), 0)
  await key("1")
  await key("a")
  assert.ok(await page.locator("#A").isDisabled())
  assert.ok(await page.locator("#bell").isDisabled())
  await key("c")
  await key("b")
  await key("1")
  assert.equal(await page.locator("#badges").innerText(), "1")
  await key("1")
  await key("a")
  assert.match(await page.locator("#hint").innerText(), /Try buoy B/)
  assert.ok(await page.locator("#dock").isDisabled())
  for (const k of ["b", "a", "c", "1"]) await key(k)
  assert.match(await page.locator("#line").innerText(), /Safe in Moon Cove/)
  assert.equal(await page.locator("#badges").innerText(), "2")
  await key("r")
  assert.equal(await page.locator("#badges").innerText(), "0")
  await page.close()

  const phone = await open(390, true)
  const tap = id => phone.locator("#" + id).tap()
  for (const id of ["help", "C", "B", "A", "bell", "village"]) await tap(id)
  for (const width of [320, 365, 366, 390, 620, 621, 850, 851, 1080]) {
    await phone.setViewportSize({ width, height: 844 })
    assert.ok(await phone.evaluate(() => {
      const sea = document.getElementById("scene").getBoundingClientRect()
      return document.body.scrollWidth <= innerWidth &&
        [...document.querySelectorAll(".lamp")].every(b => b.getBoundingClientRect().bottom < sea.bottom) &&
        [...document.querySelectorAll("button")].every(b => b.scrollWidth <= b.clientWidth)
    }), "Layout at " + width)
  }
  await phone.setViewportSize({ width: 320, height: 710 })
  for (const id of ["C", "B", "A", "dock"]) await tap(id)
  assert.match(await phone.locator("#line").innerText(), /made it to Bellwick/)
  assert.equal(await phone.locator("#badges").innerText(), "2")
  await tap("again")
  assert.equal(await phone.locator("#badges").innerText(), "0")
  assert.ok(await phone.locator("#ask").isVisible())
  assert.deepEqual(errors, [])
})
