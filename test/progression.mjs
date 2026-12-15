import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Move, ReefRunner, Respec, Train } from "../examples/progression.ts"

const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const game = yield* Game.open(Game.fromScene(ReefRunner), {})
  const recorder = yield* Replay.record(game, { checkpointInterval: 4 })
  const move = to => new Move({ to })
  const tank = new Train({ skill: "Tank" })
  const actions = [
    move(1), tank, new Train({ skill: "Fins" }), move(9), new Respec(), tank,
    ...[2, 9, 10, 9, 16].map(move), tank, ...[23, 22, 23, 24, 31, 32, 33, 34, 33].map(move)
  ]
  const checkpoints = [], refusals = [], levels = [], unlocks = []
  for (const action of actions) {
    yield* game.send(action)
    const { state, events, receipts: [receipt] } = yield* game.step()
    if (receipt._tag === "Rejected") refusals.push(receipt.reason.reason?._tag ?? receipt.reason._tag)
    for (const event of events) {
      if (event._tag === "LeveledUp") levels.push(event.level)
      if (event._tag === "Unlocked") unlocks.push(event.reward)
    }
    if ([5, 14, actions.length].includes(state.tick)) checkpoints.push(yield* game.checkpoint)
  }
  assert.deepEqual(refusals, ["InsufficientPoints", "NeedFins", "Finished"])
  assert.deepEqual(levels, [2, 3, 4, 5])
  assert.deepEqual(unlocks, ["Vault"])
  return { json: Replay.encode(yield* recorder.stop), checkpoints }
})))

const bundle = await build({
  stdin: {
    contents: `import { Effect } from "effect"
      import { Game } from "arcadekit"
      import { Replay } from "arcadekit/replay"
      import { ReefRunner } from "./examples/progression.ts"
      export const verify = json => Effect.runPromise(Effect.gen(function*() {
        const tape = yield* Replay.decode(json)
        const game = Game.fromScene(ReefRunner)
        const reset = yield* Replay.seek(game, tape, 5)
        const upgraded = yield* Replay.seek(game, tape, 14)
        const end = yield* Replay.verify(game, tape)
        return [reset.checkpoint, upgraded.checkpoint, end.checkpoint]
      }))`,
    resolveDir: process.cwd()
  },
  bundle: true, globalName: "dive", write: false
})

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const html = await readFile("dist/progression.html", "utf8")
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
  assert.deepEqual(await page.evaluate(json => dive.verify(json), run.json), run.checkpoints)
  const key = k => page.keyboard.press(k)
  assert.ok(await page.locator("#Fins").isDisabled())
  await key("ArrowRight")
  assert.equal(await page.locator("#xp").innerText(), "10 / 80 XP")
  assert.ok(await page.locator("#cell-9").isDisabled())
  await key("c")
  assert.match(await page.locator("#notice").innerText(), /Upgrade Fins/)
  await key("1")
  assert.ok(await page.locator("#cell-9").isEnabled())
  await key("c")
  await key("ArrowDown")
  assert.equal(await page.locator("#level").innerText(), "Level 3")
  assert.equal(await page.locator("#points").innerText(), "1 point")
  for (const k of ["3", "ArrowDown", "ArrowRight", "e", "ArrowRight", "c", "ArrowDown"]) await key(k)
  assert.ok(await page.locator("#victory").isVisible())
  assert.equal(await page.locator("#score").innerText(), "9 moves · 3 air left")
  await key("r")
  assert.equal(await page.locator("#xp").innerText(), "0 / 80 XP")
  assert.ok(await page.locator("#victory").isHidden())
  await page.close()

  const phone = await open(390, true)
  const tap = id => phone.locator("#" + (typeof id === "number" ? "cell-" + id : id)).tap()
  await tap(1)
  await tap("Tank")
  assert.equal(await phone.locator("#air").innerText(), "15 / 16")
  await tap("respec")
  assert.equal(await phone.locator("#air").innerText(), "11 / 12")
  for (const id of ["Tank", 2, 9, 10, 9, 16]) await tap(id)
  assert.equal(await phone.locator("#level").innerText(), "Level 4")
  assert.equal(await phone.locator("#points").innerText(), "2 points")
  assert.equal(await phone.locator("#MagnetCost").innerText(), "Needs Fins")
  for (const width of [320, 390, 520, 620, 800, 801, 1000, 1001, 1180]) {
    await phone.setViewportSize({ width, height: 844 })
    assert.ok(await phone.evaluate(() => {
      const sub = document.getElementById("diver").getBoundingClientRect()
      const here = document.querySelector(".here").getBoundingClientRect()
      return document.body.scrollWidth <= innerWidth &&
        Math.abs(sub.x + sub.width / 2 - here.x - here.width / 2) < 1 &&
        Math.abs(sub.y + sub.height / 2 - here.y - here.height / 2) < 1 &&
        [...document.querySelectorAll(".skill")].every(b => b.scrollWidth <= b.clientWidth)
    }), "Layout at " + width)
  }
  await phone.setViewportSize({ width: 320, height: 710 })
  await tap("Tank")
  assert.ok(await phone.locator("#Tank").isDisabled())
  for (const to of [23, 22, 23, 24, 31, 32, 33, 34]) await tap(to)
  assert.equal(await phone.locator("#score").innerText(), "14 moves · 6 air left")
  await tap("again")
  assert.equal(await phone.locator("#air").innerText(), "12 / 12")
  assert.equal(await phone.locator("#points").innerText(), "0 points")
  assert.deepEqual(errors, [])
  console.log("Reef Runner matched Node and Chromium at both seeks and the final checkpoint. Keyboard, touch, both routes, reassignment and restart passed.")
} finally {
  await browser.close()
}
