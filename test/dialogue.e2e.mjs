import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, soon, tabs, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Answer, Ferry, FerryLogic, Signal } from "../examples/dialogue/dialogue.ts"

const blocked = ["RadioBlocked", "QuestBlocked", "WrongSignal", "WaitForOrders"]

test("The Last Ferry preserves dialogue choices across replay and reload", async ({ browser }) => {
  const run = await Effect.runPromise(Effect.gen(function*() {
    const game = yield* Session.run(Session.local(FerryLogic), { record: true, checkpointInterval: 4 })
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
      game.send("0", Ferry.name, message)
      yield* game.tick()
      for (const fact of game.drain()) {
        if (blocked.includes(fact.tag)) refusals.push(fact.body.reason?._tag ?? fact.tag)
      }
      if ([5, 13, messages.length].includes(game.state.tick)) checkpoints.push(game.checkpoint())
    }
    assert.deepEqual(refusals, ["Stale", "Unavailable", "WrongSignal", "Stale"])
    assert.equal(game.model(Ferry).badges, 2)
    return { json: Replay.encode(game.recording()), checkpoints }
  }))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Replay } from "arcadekit/replay"
        import { FerryLogic } from "./examples/dialogue/dialogue.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const lights = yield* Replay.run(FerryLogic, tape, { at: 5, seek: true })
          const crossing = yield* Replay.run(FerryLogic, tape, { at: 13, seek: true })
          const end = yield* Replay.run(FerryLogic, tape)
          if (end.diverged.length > 0) throw new Error("Diverged at " + end.diverged.join())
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
  const reads = (id, text) => async () => assert.match(await page.locator("#" + id).innerText(), text)
  const off = id => async () => assert.ok(await page.locator("#" + id).isDisabled())
  const key = async (k, ...settled) => {
    await page.keyboard.press(k)
    for (const check of settled) await soon(check)
  }
  await soon(off("A"))
  await key("2", reads("line", /ducklings/))
  await key("1", reads("line", /Evening, keeper/), async () => assert.equal(await page.locator("#ask").count(), 0))
  await key("1", reads("line", /light its lantern/))
  await key("a", off("A"), off("bell"))
  await key("c", off("C"))
  await key("b", off("B"))
  await key("1", reads("badges", /^1$/))
  await key("1", reads("line", /Moon Cove/))
  await key("a", reads("hint", /Try buoy B/), off("dock"))
  await key("b", reads("hint", /Next signal · A/))
  await key("a", reads("hint", /Next signal · C/))
  await key("c", reads("hint", /Bring the ferry in/))
  await key("1", reads("line", /Safe in Moon Cove/), reads("badges", /^2$/))
  await key("r", reads("badges", /^0$/))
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
  await soon(async () => assert.match(await phone.locator("#line").innerText(), /made it to Bellwick/))
  assert.equal(await phone.locator("#badges").innerText(), "2")
  await tap("again")
  await soon(async () => assert.equal(await phone.locator("#badges").innerText(), "0"))
  assert.ok(await phone.locator("#ask").isVisible())
  await tabs(phone)
  assert.deepEqual(errors, [])
})
