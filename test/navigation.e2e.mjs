import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { arrived, Budget, chart, Edit, Harbor, Toggle } from "../examples/navigation.ts"

test("route changes during a search survive checkpoint restore and replay", async ({ browser }) => {
  // Record a detour with checkpoints during both searches.
  const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const session = yield* Session.open(Simulation.fromScene(Harbor), {})
    const recorder = yield* Replay.record(session, { checkpointInterval: 10 })
    let midway
    for (let i = 0; i < 450; i++) {
      if (i === 0) yield* session.send(new Toggle())
      if (i === 60) {
        yield* session.send(new Budget({ budget: 1 }))
        yield* session.send(new Edit({ x: 8, y: 4, tool: "buoy" }))
      }
      yield* session.step()
      if (i === 74) midway = yield* session.checkpoint
      if (i === 69) {
        const route = yield* session.read(s => s.model.route)
        assert.equal(route._tag, "Searching")
        assert.equal(route.expanded, 10)
      }
    }
    const model = yield* session.read(s => s.model)
    assert.ok(arrived(model))
    assert.equal(model.route._tag, "Found")
    assert.ok(model.route.path.some(p => p.x === 8 && p.y === 2))
    return { json: Replay.encode(yield* recorder.stop), midway, checkpoint: yield* session.checkpoint }
  })))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Simulation, Session } from "arcadekit"
        import { Replay } from "arcadekit/replay"
        import { Harbor } from "./examples/navigation.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const game = Simulation.fromScene(Harbor)
          const midway = yield* Replay.seek(game, tape, 75)
          const result = yield* Replay.verify(game, tape)
          return [midway.checkpoint, result.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "harbor", write: false
  })

  const html = await buildExample("navigation")
  const errors = []
  async function open(width, height, hasTouch) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch })
    page.setDefaultTimeout(5000)
    page.on("pageerror", error => errors.push(error.message))
    await page.setContent(html)
    const canvas = page.locator("canvas")
    const wait = (id, value) => page.waitForFunction(([id, value]) => document.getElementById(id).textContent === value, [id, value])
    await wait("status", "Ready")
    const edit = async (x, y) => {
      const box = await canvas.boundingBox()
      const position = { x: (x + 0.5) * box.width / chart.width, y: (y + 0.5) * box.height / chart.height }
      if (hasTouch) await canvas.tap({ position })
      else await canvas.click({ position })
    }
    return { page, canvas, wait, edit }
  }
  const { page, canvas, wait, edit } = await open(1160, 860, false)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => harbor.verify(json), run.json), [run.midway, run.checkpoint])
  await wait("cost", "18.4")
  await page.locator("#budget").press("End")
  await wait("value", "8")
  await edit(8, 4)
  await wait("cost", "21.8")
  await edit(8, 2)
  await wait("status", "No route")
  assert.equal(await page.locator("#sail").isDisabled(), true)
  await edit(8, 4)
  await wait("cost", "18.4")
  await page.locator("#sail").click()
  await wait("status", "Underway")
  await canvas.press("Space")
  await wait("status", "Paused")
  await page.locator("#reset").click()
  await wait("status", "Ready")
  await wait("value", "2")
  await page.locator("#flag").click()
  await page.locator("#flag[aria-pressed=true]").waitFor()
  await page.locator("#reset").click()
  await page.locator("#buoy[aria-pressed=true]").waitFor()
  await page.locator("#flag").click()
  await canvas.press("ArrowRight")
  await canvas.press("Enter")
  await wait("cost", "1.0")
  await page.locator("#sail").click()
  await wait("status", "Arrived")
  await page.locator("#sail").click()
  await wait("status", "Underway")
  await wait("status", "Arrived")
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("#sail").waitFor({ state: "detached" })
  await page.close()

  const phone = await open(390, 750, true)
  assert.ok(await phone.page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await phone.page.locator("#flag").tap()
  await phone.edit(3, 7)
  await phone.wait("cost", "2.0")
  await phone.page.locator("#sail").tap()
  await phone.wait("status", "Arrived")
  assert.deepEqual(errors, [])
})
