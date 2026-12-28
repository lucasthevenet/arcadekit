/**
 * The inspector over a page whose display clock the test turns by hand, so every tick and every frame it shows is
 * known in advance. `packages/devtools/test/inspect.e2e.mjs` drives the example page of the guide instead.
 */
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { soon, test } from "../../arcadekit/test/example-browser.mjs"
import { Effect } from "effect"

import { Replay } from "arcadekit/replay"
import { RinkGame } from "../../arcadekit/test/fixtures/rink/rink.ts"

const bundle = await build({ entryPoints: ["packages/devtools/test/inspector.browser.ts"], bundle: true, write: false, globalName: "checks" })

async function setup(browser, example) {
  const errors = []
  const page = await browser.newPage({ offline: true })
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
    assert.deepEqual(errors, [])
  }
  return { page, ui, click, tick, advance, scrub, dispose }
}

test("the launcher and panel render the docs branding offline", async ({ browser }) => {
  const { page, ui, click, dispose } = await setup(browser, "rink")
  const mark = await readFile("apps/docs/public/mark.svg", "utf8")
  const checkMark = async selector => {
    const svg = ui.locator(selector + " .mark svg")
    await svg.waitFor()
    assert.ok(await svg.evaluate((element, source) =>
      element.isEqualNode(new DOMParser().parseFromString(source, "image/svg+xml").documentElement), mark))
  }
  await checkMark("#launcher")
  await page.setViewportSize({ width: 320, height: 600 })
  await click("launcher")
  await checkMark("header")
  const loaded = await ui.locator("main").evaluate(async panel => {
    const fonts = await panel.ownerDocument.fonts.ready
    return [...fonts].filter(font => font.status === "loaded").map(font => font.family).sort()
  })
  assert.deepEqual(loaded, ["Geist Variable", "Jersey 10", "JetBrains Mono Variable"])
  assert.ok(await ui.locator("header").evaluate(el => el.scrollWidth === el.clientWidth))
  await dispose()
})

test("choose a corner and dismiss the picker without minimizing the inspector", async ({ browser }) => {
  const { page, ui, click, dispose } = await setup(browser, "rink")
  const position = ui.getByRole("button", { name: "Inspector position" })
  const picker = ui.getByRole("group", { name: "Move to corner" })
  const selected = picker.getByRole("button", { pressed: true })
  await click("launcher")
  await position.press("Enter")
  assert.equal(await selected.innerText(), "Bottom right")
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Enter")
  await picker.waitFor({ state: "hidden" })
  const frame = page.locator("iframe")
  const box = await frame.boundingBox()
  assert.deepEqual([box.x, box.y], [12, 12])
  await position.click()
  assert.equal(await selected.innerText(), "Top left")
  await page.keyboard.press("Escape")
  await picker.waitFor({ state: "hidden" })
  assert.ok(await position.isVisible())
  await position.click()
  await page.locator("[data-arcadekit-surface]").focus()
  await picker.waitFor({ state: "hidden" })
  await click("close")
  const launcher = await frame.boundingBox()
  assert.deepEqual([launcher.x, launcher.y], [12, 12])
  await dispose()
})

test("switch live profile views with one click across a refresh", async ({ browser }) => {
  const { page, ui, click, tick, advance, dispose } = await setup(browser, "rink")
  await click("launcher")
  await click("profile")
  await advance(0)
  for (const [i, name] of ["Frames", "Memory", "Network", "Ticks"].entries()) {
    const button = ui.getByRole("button", { name, exact: true })
    await button.hover()
    await page.mouse.down()
    // Make the inspector display a new tick between the press and release.
    await advance((i + 1) * 17)
    await tick(i + 2)
    await page.mouse.up()
    assert.equal(await button.getAttribute("aria-pressed"), "true", name)
  }
  await dispose()
})

/**
 * Hold a press for longer than the live panel's refresh interval, as a person does. The mouse goes to where the control
 * is, because the refresh replaces it too often for Playwright to call it stable.
 */
async function press(page, control) {
  const box = await soon(async () => {
    const found = await control.boundingBox()
    assert.ok(found)
    return found
  })
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(250)
  await page.mouse.up()
}

test("select a node of a live page with a press that outlasts a refresh", async ({ browser }) => {
  const { page, ui, click, tick, advance, dispose } = await setup(browser, "rink")
  await click("launcher")
  await advance(0)
  await advance(17)
  await tick(2)
  const nodes = ui.locator(".node")
  const pressed = ui.locator(".node[aria-pressed=true]")
  assert.equal(await nodes.count(), 6)
  for (const index of [2, 1]) {
    await press(page, nodes.nth(index))
    assert.equal(await pressed.getAttribute("title"), await nodes.nth(index).getAttribute("title"))
  }
  // The panel goes on following the game once the press ends.
  await advance(34)
  await tick(3)
  assert.match(await ui.locator("#status").innerText(), /Live/i)

  // The space bar clicks on release too, and the keyboard goes back to the game when the page takes the focus.
  await nodes.nth(0).focus()
  await page.keyboard.down("Space")
  await page.waitForTimeout(250)
  await page.keyboard.up("Space")
  assert.equal(await pressed.getAttribute("title"), await nodes.nth(0).getAttribute("title"))
  await page.locator("[data-arcadekit-surface]").focus()
  await page.waitForTimeout(250)
  assert.ok(await page.evaluate(() => document.activeElement.matches("[data-arcadekit-surface]")))
  await dispose()
})

test("browse the world and the activity of a live session", async ({ browser }) => {
  const { page, ui, click, tick, dispose } = await setup(browser, "couriers")
  await tick(1)
  await press(page, ui.getByRole("button", { name: "Next entity" }))
  assert.equal(await ui.getByRole("spinbutton", { name: "Entity index" }).inputValue(), "1")
  const component = ui.locator(".branch", { hasText: "Position" })
  await press(page, component)
  assert.equal(await component.getAttribute("aria-expanded"), "false")
  await click("activity")
  const row = ui.locator(".log").first()
  await press(page, row)
  assert.equal(await row.getAttribute("aria-expanded"), "true")
  assert.ok(await ui.locator("#content .branch").count() > 0)
  await dispose()
})

test("scrub and export a recorded game", async ({ browser }) => {
  const { page, ui, click, tick, advance, scrub, dispose } = await setup(browser, "rink")
  const state = () => page.evaluate(() => game.state())
  // The host runs its first tick when it mounts, before a tool can watch it.
  await advance(0)
  await page.locator("[data-arcadekit-surface]").focus()
  await page.keyboard.down("ArrowRight")
  await advance(70)
  await advance(120)
  const report = await page.evaluate(() => game.profile())
  assert.deepEqual(report.frames.map(f => [f.tick, f.intervalMs, f.steps]), [[1, null, 0], [5, 70, 4], [8, 50, 3]])
  assert.deepEqual(report.ticks.map(t => t.tick), [3, 4, 5, 6, 7, 8])
  assert.deepEqual(await state(), [8, 174])
  await click("launcher")
  await tick(8)
  assert.equal(await ui.locator("#oldest").innerText(), "3")
  await ui.locator("#session").selectOption({ index: 1 })
  assert.equal(await ui.locator("#content .changed").innerText(), "174")

  // A paused game keeps its tick whatever the display does.
  await click("pause")
  await advance(2000)
  assert.deepEqual(await state(), [8, 174])
  await scrub(3)
  await tick(3)
  // The oldest commit has none before it to compare with, so its value is shown and not marked.
  assert.match(await ui.locator("#content").innerText(), /\b164\b/)
  // The canvas draws the selected tick, and the game stays where it was.
  const drawn = () => page.evaluate(() => [game.pixel(158), game.pixel(180)])
  await advance(3000)
  assert.deepEqual(await drawn(), [255, 0])
  assert.deepEqual(await state(), [8, 174])
  await scrub(8)
  await advance(3017)
  assert.deepEqual(await drawn(), [0, 255])
  await scrub(3)
  await tick(3)
  assert.equal(JSON.parse(await page.evaluate(() => game.checkpoint())).tick, 3)

  async function download(id) {
    const ready = page.waitForEvent("download")
    await click(id)
    const file = await ready
    return readFile(await file.path(), "utf8")
  }
  assert.equal(await download("checkpoint"), await page.evaluate(() => game.checkpoint()))
  // The recording holds the whole match, not the window, so it replays from its first tick.
  const tape = await Effect.runPromise(Replay.decode(await download("replay")))
  assert.deepEqual([tape.start, tape.ticks.length], [0, 8])
  const end = await Effect.runPromise(Replay.verify(RinkGame, tape))
  assert.equal(end.state.game.read(rink => rink.x), 174)
  assert.equal(await page.evaluate(() => game.verify()), true)
  await click("next")
  await tick(4)
  await click("previous")
  await tick(3)

  // Stepping from the newest tick runs one, and the clock forgets the time the game stood still.
  await click("latest")
  await click("pause")
  await advance(4000)
  await click("next")
  await advance(5000)
  await tick(9)
  await advance(6000)
  const stepped = await page.evaluate(() => game.profile())
  const last = stepped.frames.find(frame => frame.tick === 9)
  assert.equal(last.steps, 1)
  await page.keyboard.up("ArrowRight")
  assert.equal((await state())[0], 9)
  await click("pause")
  await advance(8000)
  const [resumed] = await state()
  await advance(8017)
  assert.equal((await state())[0], resumed + 1)

  await click("clear")
  assert.equal((await page.evaluate(() => game.profile())).frames.length, 0)
  assert.equal((await page.evaluate(() => game.profile())).ticks.length, 0)
  await click("position")
  await ui.getByRole("button", { name: "Top left" }).click()
  assert.equal((await page.locator("iframe").boundingBox()).x, 12)

  // Closing the panel resumes the game, and stopping the tool leaves it running.
  await click("pause")
  await ui.locator("#pause").press("Escape")
  await ui.locator("#launcher").waitFor()
  const [closed] = await state()
  await advance(10000)
  await advance(10017)
  assert.ok((await state())[0] > closed)
  await click("launcher")
  await click("pause")
  await page.evaluate(() => game.stop())
  assert.equal(await page.locator("iframe").count(), 0)
  const [stopped] = await state()
  await advance(11000)
  await advance(11017)
  assert.ok((await state())[0] > stopped)

  // A slow display drops what it could not catch up on, and a new tool counts it.
  await page.evaluate(() => game.remount())
  await advance(12000)
  const slow = await page.evaluate(() => game.replacement())
  assert.equal(slow.frames[0].steps, 5)
  assert.equal(slow.summary.dropped, 54)
  await dispose()
})

test("two panels on one page, of which one goes back and the other stays live", async ({ browser }) => {
  const { page, advance, dispose } = await setup(browser, "rink")
  const drawn = () => page.evaluate(() => [game.pixel(158), game.pixel(180)])
  await advance(0)
  await page.locator("[data-arcadekit-surface]").focus()
  await page.keyboard.down("ArrowRight")
  await page.evaluate(() => game.remount())
  await advance(70)
  await advance(120)
  const [one, other] = [0, 1].map(n => page.locator("iframe[title='Arcadekit inspector']").nth(n).contentFrame())
  for (const ui of [one, other]) {
    await ui.locator("#launcher").click()
    await ui.getByText("Tick 8", { exact: true }).waitFor()
  }
  await one.locator("#pause").click()
  await advance(2000)
  assert.deepEqual(await drawn(), [0, 255])
  await one.locator("#cursor").evaluate(slider => {
    slider.value = "3"
    slider.dispatchEvent(new Event("input"))
  })
  // Longer than the other panel takes to refresh.
  await page.waitForTimeout(250)
  await advance(3000)
  assert.deepEqual(await drawn(), [255, 0])
  assert.equal(await other.locator("#tick").innerText(), "Tick 8")

  // Both have the same clock, so either of them starts the game again.
  await other.locator("#pause").click()
  await advance(4000)
  await advance(4017)
  assert.ok((await page.evaluate(() => game.state()))[0] > 8)
  await dispose()
})

test("pick between the games that run under one panel", async ({ browser }) => {
  const { page, ui, click, tick, advance, dispose } = await setup(browser, "several")
  const picker = ui.locator("#session"), content = ui.locator("#content")
  const ticks = () => page.evaluate(() => game.ticks())
  // A page that `Browser.game` made goes by the name of its game. With several games, each option names its game too.
  const games = () => picker.locator("optgroup").evaluateAll(groups =>
    groups.map(({ label, children }) => [label, children[0].textContent, children.length]))
  assert.deepEqual(await games(), [["Rink", "Rink · Page", 2], ["Rink 2", "Rink 2 · Page", 2], ["Couriers", "Couriers · Session", 1]])
  await advance(0)
  await advance(50)
  await tick(4)

  // The panel stops one game, and the other two run on.
  await click("pause")
  await advance(100)
  assert.deepEqual(await ticks(), [4, 7])
  await page.evaluate(() => game.step())
  await picker.selectOption({ index: 2 })
  await tick(7)
  assert.match(await ui.locator("#status").innerText(), /Live/i)
  assert.equal(await ui.locator("#oldest").innerText(), "2")
  // Leaving the first rink started it again.
  await advance(1000)
  await advance(1017)
  const [first] = await ticks()
  assert.ok(first > 4)

  await picker.selectOption({ index: 4 })
  await tick(1)
  assert.match(await content.innerText(), /Couriers/)
  assert.equal(await ui.locator("#pause").getAttribute("title"), "Freeze history")

  // The game on show ends, and the one that came after it takes its place.
  await picker.selectOption({ index: 2 })
  await page.evaluate(() => game.close(1))
  assert.deepEqual((await games()).map(([name]) => name), ["Rink", "Couriers"])
  assert.equal(await picker.evaluate(select => select.selectedOptions[0].parentElement.label), "Couriers")
  await page.evaluate(() => game.close(0))
  await picker.waitFor({ state: "hidden" })
  assert.match(await content.innerText(), /Couriers/)
  await dispose()
})

test("show whose branch a node is in", async ({ browser }) => {
  const { ui, tick, dispose } = await setup(browser, "track")
  await tick(1)
  const content = ui.locator("#content")
  assert.doesNotMatch(await content.locator(".held").innerText(), /Player/, "the track belongs to nobody")
  await content.getByRole("button", { name: /^Car/ }).nth(1).click()
  assert.match((await content.locator(".held").innerText()).replaceAll(/\s+/g, " "), /Player \{2\} id "?1"? slot 1/)
  await dispose()
})

test("step the ECS world of a bare session", async ({ browser }) => {
  const { page, ui, click, tick, dispose } = await setup(browser, "couriers")
  await tick(1)
  const content = ui.locator("#content")
  const text = await content.innerText()
  for (const label of ["gen 1", "Position", "FinishLine", "Delivery", "<img"]) assert.ok(text.includes(label), text)
  // A parcel named like markup is shown as text.
  assert.equal(await content.locator("img").count(), 0)
  const index = ui.getByRole("spinbutton", { name: "Entity index" })
  assert.equal(await index.inputValue(), "0")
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
  await tick(6)
  assert.deepEqual((await page.evaluate(() => game.profile())).ticks.map(t => t.tick), [4, 5, 6])
  await click("profile")
  await ui.getByRole("button", { name: "Memory", exact: true }).click()
  assert.match(await content.innerText(), /entit/i)
  await dispose()
})

test("the panel refuses what it cannot do and lets go when its layer does", async ({ browser }) => {
  const errors = []
  const page = await browser.newPage()
  page.on("pageerror", e => errors.push(e.message))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(() => checks.refusals()), {
    window: "DevToolsUnavailable", early: "DevToolsReadFailed", unrecorded: "DevToolsReadFailed",
    both: [[1], [1]], closed: "DevToolsReadFailed", rest: [1, 2], tick: 3
  })
  assert.equal(await page.locator("iframe").count(), 0)
  await page.close()
  assert.deepEqual(errors, [])
})
