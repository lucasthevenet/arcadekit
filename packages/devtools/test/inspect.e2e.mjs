/**
 * The inspector on the page of its guide, `packages/devtools/test/fixtures/inspector`, whose node holds one session.
 * `packages/devtools/test/inspector.e2e.mjs` covers the panel over a page whose clock the test turns by hand.
 */
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { browserTest, soon } from "../../arcadekit/test/example-browser.mjs"

browserTest("inspector", async open => {
  const page = await open()
  const ui = page.frameLocator("iframe[title='Arcadekit inspector']")
  const click = id => ui.locator("#" + id).click()
  const content = ui.locator("#content")
  await ui.locator("#tick").waitFor()

  // The panel opens with the page, over a page whose only session is the courier route.
  assert.match(await ui.locator("#status").innerText(), /Live/i)
  const options = await ui.locator("#session option").allInnerTexts()
  assert.equal(options.length, 2)
  assert.equal(options[0], "Page")
  assert.match(options[1], /Route/)
  // A panel is empty until the first tick it watches.
  await content.getByText("Sorter").first().waitFor()

  // The test goes to the tick of a dispatch, and from there back four more.
  await soon(async () => assert.ok(Number((await ui.locator("#tick").innerText()).replace("Tick ", "")) > 5))
  // Three dispatches: two the session accepts and one it refuses.
  await page.locator("[data-arcadekit-surface]").focus()
  await page.keyboard.press("Space")
  await page.keyboard.press("Enter")
  await page.keyboard.press("KeyX")
  await page.getByRole("status").getByText("2 dispatched · 1 refused").waitFor()

  // The activity of the session: two dispatches accepted, one refused, under the session's own path.
  await click("pause")
  assert.match(await ui.locator("#status").innerText(), /Paused/i)
  await ui.locator("#session").selectOption({ index: 1 })
  await click("activity")
  await ui.locator("#query").fill("dispatched")
  await ui.locator(".log").first().waitFor()
  assert.equal(await ui.locator(".log").count(), 2)
  await ui.locator("#query").fill("invalidspeed")
  assert.equal(await ui.locator(".log").count(), 1)
  await ui.locator(".log").click()
  assert.match(await content.innerText(), /InvalidSpeed/)

  // The ECS world in the session, entity by entity.
  await ui.locator("#query").fill("")
  await click("world")
  const text = await content.innerText()
  for (const label of ["gen 1", "Position", "Cargo", "FinishLine", "Drift"]) {
    assert.ok(text.includes(label), label + " missing from " + text)
  }
  const index = ui.getByRole("spinbutton", { name: "Entity index" })
  await ui.getByRole("button", { name: "Next entity" }).click()
  assert.equal(await index.inputValue(), "1")
  await index.fill("400")
  await index.press("Enter")
  assert.match(await content.innerText(), /not live/)

  // The profile of a paused page: a tick cost, and what the nodes and systems of the session took.
  await click("profile")
  assert.match(await content.innerText(), /Sorter\/Route/)
  for (const name of ["Frames", "Memory", "Network", "Ticks"]) {
    const button = ui.getByRole("button", { name, exact: true })
    await button.click()
    assert.equal(await button.getAttribute("aria-pressed"), "true", name)
  }
  const profile = async () => {
    const ready = page.waitForEvent("download")
    await click("report")
    return JSON.parse(await readFile(await (await ready).path(), "utf8"))
  }
  const report = await profile()
  assert.equal(report.format, 3)
  assert.ok(report.frames.length > 0, "no display frames")
  assert.ok(report.ticks.some(tick => tick.nodes.length > 0), "no measured node")
  assert.ok(report.ticks.every(tick => tick.ms !== null), "a host tick was not measured")

  // Scrubbing holds a tick without asking the game to run one again.
  await click("nodes")
  const live = Number((await ui.locator("#tick").innerText()).replace("Tick ", ""))
  await ui.locator("#cursor").evaluate((slider, at) => {
    slider.value = String(at)
    slider.dispatchEvent(new Event("input"))
  }, live - 4)
  await ui.getByText("Tick " + (live - 4), { exact: true }).waitFor()
  assert.match(await ui.locator("#status").innerText(), /History/i)
  await click("next")
  await ui.getByText("Tick " + (live - 3), { exact: true }).waitFor()
  await click("previous")
  await ui.getByText("Tick " + (live - 4), { exact: true }).waitFor()

  // The exports: a checkpoint of the selected tick, and the recording this session kept.
  const download = async id => {
    const ready = page.waitForEvent("download")
    await click(id)
    return readFile(await (await ready).path(), "utf8")
  }
  const checkpoint = JSON.parse(await download("checkpoint"))
  assert.equal(checkpoint.tick, live - 4)
  assert.equal(checkpoint.game, "Couriers")
  assert.equal(checkpoint.format, 10)
  // Opening that checkpoint back shows the same commit, read against the session's own game.
  await ui.locator("#load").click()
  await ui.locator("#file").setInputFiles({
    name: "route.checkpoint.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(checkpoint))
  })
  await ui.getByText("Checkpoint of tick " + (live - 4)).waitFor()
  assert.match(await ui.locator("#status").innerText(), /Opened/i)
  assert.match(await content.innerText(), /Couriers/)
  await click("latest")
  assert.match(await ui.locator("#status").innerText(), /Live/i)

  // A session with no recording says so instead of writing an empty file.
  await click("replay")
  await ui.getByText("This session does not record").waitFor()

  // The panel minimizes to its launcher, leaves the game running and gives the keyboard back to it.
  await click("close")
  await ui.locator("#launcher").waitFor()
  await page.keyboard.press("Space")
  await page.getByRole("status").getByText("3 dispatched · 1 refused").waitFor()
  await click("launcher")
  await page.keyboard.press("Escape")
  await ui.locator("#launcher").waitFor()
  await page.keyboard.press("Space")
  await page.getByRole("status").getByText("4 dispatched · 1 refused").waitFor()
  await page.close()
}, { from: import.meta.url })
