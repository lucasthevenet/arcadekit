import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { buildExample, test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Input, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Budget, Controls, HarborGame, chart } from "./fixtures/navigation/navigation.ts"

/** The frame of a tap in the middle of a cell, which drops a buoy there or takes one away. */
const tap = (x, y) => Input.raise({
  ...Input.neutral,
  actions: { [Controls.X.id]: (x + 0.5) / chart.width * 2 - 1, [Controls.Y.id]: (y + 0.5) / chart.height * 2 - 1 }
}, Controls.Tap)

test("route changes during a search survive checkpoint restore and replay", async ({ browser }) => {
  // Record a detour with checkpoints during both searches.
  const run = await Effect.runPromise(Effect.gen(function*() {
    const session = yield* Session.run(HarborGame, { record: true, checkpointInterval: 10 })
    let midway
    for (let i = 0; i < 450; i++) {
      if (i === 0) session.press("0", Controls.Sail)
      if (i === 60) session.tell("0", new Budget({ budget: 1 }))
      yield* session.tick({ 0: i === 60 ? tap(8, 4) : Input.neutral })
      if (i === 74) midway = session.checkpoint()
      if (i === 69) {
        const route = session.read(harbor => harbor.boat.route)
        assert.equal(route._tag, "Searching")
        assert.equal(route.expanded, 10)
      }
    }
    assert.ok(session.read(harbor => harbor.arrived))
    const route = session.read(harbor => harbor.boat.route)
    assert.equal(route._tag, "Found")
    assert.ok(route.path.some(p => p.x === 8 && p.y === 2))
    return { json: Replay.encode(session.recording()), midway, checkpoint: session.checkpoint() }
  }))

  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Replay } from "arcadekit/replay"
        import { HarborGame } from "./packages/arcadekit/test/fixtures/navigation/navigation.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const midway = yield* Replay.run(HarborGame, tape, { at: 75, seek: true })
          const result = yield* Replay.run(HarborGame, tape)
          if (result.diverged.length > 0) throw new Error("Diverged at " + result.diverged.join())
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
  // Enter needs both the moved cursor and the new tool, and the page only shows the tool. The game never takes a click
  // before a key that was pressed earlier, so once the tool has changed the cursor has moved too.
  await canvas.press("ArrowRight")
  await page.locator("#flag").click()
  await page.locator("#flag[aria-pressed=true]").waitFor()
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
