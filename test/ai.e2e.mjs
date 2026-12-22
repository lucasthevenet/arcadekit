import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { flowers, height, Meadow, MeadowLogic, Select, Weather, width } from "../examples/ai/ai.ts"

test("the garden simulation matches Node for 610 ticks and reacts to pointer and touch", async ({ browser }) => {
  // The bee takes shelter with nectar, then finishes its delivery and changes destination.
  const run = await Effect.runPromise(Effect.gen(function*() {
    const session = Session.run(Session.local(MeadowLogic), { record: true, checkpointInterval: 30 })
    const send = message => session.send("0", Meadow.name, message)
    const checkpoints = []
    for (let tick = 1; tick <= 610; tick++) {
      if (tick === 116) send(new Weather())
      if (tick === 220) send(new Select({ flower: 2 }))
      yield* session.tick()
      const model = session.model(Meadow)
      if (tick === 388) {
        assert.equal(model.sky.value, "Drizzle")
        assert.equal(model.bee.active, "Shelter")
        assert.equal(model.bee.board.nectar, 0)
      }
      if (tick === 610) {
        assert.equal(model.bee.board.honey, 1)
        assert.equal(model.flower, 2)
      }
      if ([78, 388, 610].includes(tick)) checkpoints.push(session.checkpoint())
    }
    return { json: Replay.encodeSession(session.recording()), checkpoints }
  }))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Replay } from "arcadekit/replay"
        import { MeadowLogic } from "./examples/ai/ai.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decodeSession(json)
          const gather = yield* Replay.run(MeadowLogic, tape, { at: 78, seek: true })
          const shower = yield* Replay.run(MeadowLogic, tape, { at: 388, seek: true })
          const final = yield* Replay.run(MeadowLogic, tape)
          if (final.diverged.length > 0) throw new Error("Diverged at " + final.diverged.join())
          return [gather.checkpoint, shower.checkpoint, final.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "meadow", write: false
  })
  const html = await buildExample("ai")
  const errors = []
  const open = async (viewport, hasTouch = false) => {
    const page = await browser.newPage({ viewport, hasTouch })
    page.setDefaultTimeout(5500)
    page.on("pageerror", error => errors.push(error.message))
    await page.setContent(html)
    await page.waitForFunction(() => Number(document.querySelector("#elapsed").textContent) > 0)
    const wait = (id, text) => page.waitForFunction(([id, text]) => document.getElementById(id).textContent === text, [id, text])
    const canvas = page.locator("canvas")
    const pick = async index => {
      const box = await canvas.boundingBox()
      const point = flowers[index]
      const position = { x: point.x * box.width / width, y: point.y * box.height / height }
      if (hasTouch) await canvas.tap({ position })
      else await canvas.click({ position })
      await page.locator(`#flower${index}[aria-pressed=true]`).waitFor()
    }
    return { page, canvas, pick, wait }
  }
  const { page, canvas, pick, wait } = await open({ width: 1160, height: 840 })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => meadow.verify(json), run.json), run.checkpoints)
  await page.locator("#weather").click()
  await wait("sky", "Rain")
  await page.locator("#shelter.active").waitFor()
  await wait("task", "Waiting for sunshine")
  await page.locator("#pause").click()
  await wait("pauseLabel", "Resume")
  const ticks = Number(await page.locator("#elapsed").textContent())
  await page.locator("#advance").click()
  await wait("elapsed", String(ticks + 1))
  await canvas.press("n")
  await wait("elapsed", String(ticks + 2))
  await pick(2)
  await canvas.press("2")
  await page.locator("#flower1[aria-pressed=true]").waitFor()
  await canvas.press("r")
  await wait("sky", "Sunny")
  await canvas.press("Space")
  await wait("pauseLabel", "Pause")
  assert.equal(await page.locator("#advance").isDisabled(), true)
  await page.locator("#reset").click()
  await page.locator("#flower0[aria-pressed=true]").waitFor()
  await wait("task", "Gathering nectar")
  await page.locator("#deliver.active").waitFor()
  await wait("honey", "1")
  await page.locator("#flower1[aria-pressed=true]").waitFor()
  await page.close()

  const phone = await open({ width: 390, height: 750 }, true)
  await phone.pick(2)
  await phone.wait("task", "Flying to flower 3")
  await phone.page.locator("#weather").tap()
  await phone.wait("sky", "Rain")
  await phone.page.locator("#pause").tap()
  await phone.wait("pauseLabel", "Resume")
  for (const width of [320, 390, 760, 768, 870, 900]) {
    await phone.page.setViewportSize({ width, height: 740 })
    assert.ok(await phone.page.evaluate(() => document.body.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
})
