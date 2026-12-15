import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Rink } from "../examples/rink.ts"

const bundle = await build({ entryPoints: ["test/inspector.browser.ts"], bundle: true, write: false, globalName: "checks" })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
const errors = []
async function setup(example) {
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  page.on("pageerror", e => errors.push(e.message))
  await page.setContent("<style>button{display:none}body{background:#cfd8e7}</style>")
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(async name => { window.game = await checks[name]() }, example)
  const ui = page.frameLocator("iframe[title='Arcadekit inspector']")
  const click = id => ui.locator("#" + id).click()
  const tick = n => ui.getByText("Tick " + n, { exact: true }).waitFor()
  const advance = time => page.evaluate(t => game.advance(t), time)
  const scrub = index => ui.locator("#cursor").evaluate((slider, position) => {
    slider.value = String(position)
    slider.dispatchEvent(new Event("input"))
  }, index)
  const dispose = async () => {
    await page.evaluate(() => game.dispose())
    assert.equal(await page.locator("iframe").count(), 0)
    await page.close()
  }
  return { page, ui, click, tick, advance, scrub, dispose }
}

async function rink() {
  const { page, ui, click, tick, advance, scrub, dispose } = await setup("rink")
  assert.equal(await page.evaluate(() => game.duplicate), "InspectorUnavailable")
  const state = () => page.evaluate(() => game.state())
  await advance(0)
  await page.locator("canvas").focus()
  await page.keyboard.down("ArrowRight")
  await advance(70)
  await advance(120)
  const report = await page.evaluate(() => game.profile())
  assert.deepEqual(report.frames.map(f => [f.tick, f.intervalMs, f.steps]), [[0, null, 0], [4, 70, 4], [7, 50, 3]])
  assert.deepEqual(report.ticks.map(t => t.tick), [2, 3, 4, 5, 6, 7])
  assert.deepEqual(await state(), [7, 174])
  await click("launcher")
  await tick(7)
  assert.equal(await ui.locator("#oldest").innerText(), "1")
  assert.equal(await ui.locator("#content .changed").innerText(), "174")
  await click("pause")
  await advance(2000)
  assert.deepEqual(await state(), [7, 174])
  await scrub(0)
  await tick(1)
  await advance(3000)
  assert.equal(await page.evaluate(() => game.pixel(162)), 255)
  assert.equal(await page.evaluate(() => game.pixel(174)), 0)
  assert.deepEqual(await state(), [7, 174])
  assert.equal(JSON.parse(await page.evaluate(() => game.checkpoint())).tick, 1)
  async function download(id) {
    const ready = page.waitForEvent("download")
    await click(id)
    const file = await ready
    return readFile(await file.path(), "utf8")
  }
  assert.equal(await download("checkpoint"), await page.evaluate(() => game.checkpoint()))
  const tape = await Effect.runPromise(Replay.decode(await download("replay")))
  assert.deepEqual([tape.initial.tick, tape.endTick], [1, 7])
  const end = await Effect.runPromise(Replay.verify(Game.fromScene(Rink), tape, { build: "rink-v1" }))
  assert.equal(end.state.model.x, 174)
  await click("next")
  await tick(2)
  await click("previous")
  await tick(1)
  await click("latest")
  await advance(4000)
  assert.equal(await page.evaluate(() => game.pixel(174)), 255)
  await click("next")
  await advance(5000)
  await tick(8)
  await advance(6000)
  const stepped = await page.evaluate(() => game.profile())
  assert.equal(stepped.frames.length, 4)
  assert.equal(stepped.frames[3].intervalMs, null)
  assert.equal(stepped.frames[3].steps, 1)
  assert.deepEqual(await state(), [8, 174])
  await click("pause")
  await advance(8000)
  assert.deepEqual(await state(), [8, 174])
  await advance(8017)
  assert.deepEqual(await state(), [9, 174])
  await click("clear")
  assert.equal((await page.evaluate(() => game.recording())).ticks.length, 0)
  assert.equal((await page.evaluate(() => game.profile())).frames.length, 0)
  await ui.locator("#position").selectOption("TopLeft")
  assert.equal((await page.locator("iframe").boundingBox()).x, 12)
  await click("pause")
  await ui.locator("#pause").press("Escape")
  await ui.locator("#launcher").waitFor()
  await advance(10000)
  await advance(10017)
  assert.deepEqual(await state(), [10, 174])
  await click("launcher")
  await click("pause")
  await page.evaluate(() => game.stop())
  assert.equal(await page.locator("iframe").count(), 0)
  await advance(11000)
  await advance(11017)
  assert.deepEqual(await state(), [11, 174])
  await page.evaluate(() => game.remount())
  await advance(12000)
  const slow = await page.evaluate(() => game.replacement())
  assert.equal(slow.summary.dropped, 54)
  assert.equal(slow.frames[0].steps, 5)
  await dispose()
}

async function relay() {
  const { page, ui, click, tick, advance, scrub, dispose } = await setup("relay")
  await advance(0)
  for (const [i, code] of ["Enter", "Space", "Space", "KeyP"].entries()) {
    await page.evaluate(code => game.key(code), code)
    await advance((i + 1) * 17)
  }
  await tick(4)
  await click("pause")
  assert.equal(await ui.locator(".scene").count(), 2)
  await ui.locator(".scene", { hasText: "Race" }).click()
  assert.match(await ui.locator("#content").innerText(), /charges/)
  await click("activity")
  await ui.locator("#kind").selectOption("Rejected")
  assert.equal(await ui.locator(".log").count(), 1)
  await ui.locator(".log").click()
  await tick(3)
  await ui.getByRole("button", { name: /reason/ }).click()
  assert.match(await ui.locator("#content").innerText(), /CoolingDown/)
  await ui.locator("#kind").selectOption("")
  await ui.locator("#query").fill("boosted")
  assert.equal(await ui.locator(".log").count(), 1)
  await ui.locator("#query").fill("")
  await ui.locator("#kind").selectOption("Transition")
  assert.equal(await ui.locator(".log").count(), 2)
  await scrub(0)
  await advance(1000)
  assert.match(await ui.locator("#notice").innerText(), /Retired/)
  await click("scenes")
  assert.match(await ui.locator(".scene").innerText(), /Lobby/)
  assert.deepEqual(await page.evaluate(() => game.verify()), [true, true])
  await dispose()
}

async function couriers() {
  const { page, ui, click, tick, dispose } = await setup("couriers")
  await tick(1)
  await click("world")
  await click("pause")
  const content = ui.locator("#content")
  const text = await content.innerText()
  for (const label of ["gen 1", "Position", "FinishLine", "Delivery", "<img"]) assert.ok(text.includes(label), text)
  const index = ui.getByRole("spinbutton", { name: "Entity index" })
  assert.equal(await index.inputValue(), "0")
  assert.equal(await content.locator("img").count(), 0)
  await ui.getByRole("button", { name: "Next entity" }).click()
  assert.match(await content.innerText(), /books/)
  await index.fill("200")
  await index.press("Enter")
  assert.match(await content.innerText(), /not live/)
  await ui.getByRole("button", { name: "Previous entity" }).click()
  assert.equal(await index.inputValue(), "1")
  await page.setViewportSize({ width: 360, height: 590 })
  assert.ok(await ui.locator("main").evaluate(el => el.scrollWidth === el.clientWidth))
  for (let i = 0; i < 5; i++) await page.evaluate(() => game.step())
  assert.equal((await page.evaluate(() => game.recording())).endTick, 1)
  assert.deepEqual((await page.evaluate(() => game.profile())).ticks.map(t => t.tick), [1])
  await click("pause")
  await tick(6)
  assert.deepEqual((await page.evaluate(() => game.profile())).ticks.map(t => t.tick), [4, 5, 6])
  assert.equal((await page.evaluate(() => game.recording())).initial.tick, 3)
  assert.equal(await page.evaluate(() => game.verify()), true)
  assert.match(await content.innerText(), /1 live/)
  await dispose()
}

async function lifecycle() {
  const page = await browser.newPage()
  page.on("pageerror", e => errors.push(e.message))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(() => checks.lifecycle()), {
    start: 1, pending: 1, sleeping: "sleeping", end: true, branch: true, closed: "RecordingError"
  })
  assert.deepEqual(await page.evaluate(() => checks.broken()), {
    invalid: "InspectorUnavailable", failure: "RecordingError", tick: 1, recovered: 3
  })
  assert.deepEqual(await page.evaluate(() => checks.exclusive()), {
    error: "InspectorUnavailable", hidden: true, ticks: 1, disabled: true
  })
  assert.equal(await page.locator("iframe").count(), 0)
  await page.close()
}

try {
  await rink()
  await relay()
  await couriers()
  await lifecycle()
  assert.deepEqual(errors, [])
  console.log("Inspector verified on a browser scene, stacked match and manually stepped ECS world")
} finally {
  await browser.close()
}
