/**
 * Peg Drop under the inspector.
 *
 * A node of the page holds one session, so the panel's clock, profile and collision overlay all act on the board, and
 * the score in the page comes from what the game announced.
 */
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { browserTest } from "../../arcadekit/test/example-browser.mjs"

browserTest("profiling", async open => {
  const page = await open(1150)
  const ui = page.frameLocator("iframe[title='Arcadekit inspector']")
  const byId = name => ui.locator("#" + name)
  const mode = name => ui.getByRole("button", { name, exact: true }).click()
  await ui.locator(".system", { hasText: "Physics2D" }).waitFor()
  await page.waitForFunction(() => Number(document.querySelector("#score").textContent) > 0)
  await page.click("#burst")
  await page.locator("article canvas").click({ position: { x: 192, y: 100 } })
  await byId("collisions").click()
  const lines = page.locator("[data-arcadekit-collisions]")
  await lines.waitFor()
  assert.equal(await lines.evaluate(canvas => getComputedStyle(canvas).pointerEvents), "none")
  const bounds = await page.locator("article canvas").boundingBox()
  assert.deepEqual(await lines.boundingBox(), bounds)
  const pixels = () => lines.evaluate(canvas => {
    const { width, height } = canvas
    const { data } = canvas.getContext("2d").getImageData(0, 0, width, height)
    let hash = 0
    for (let i = 3; i < data.length; i += 4) hash = ((hash * 31) + data[i]) >>> 0
    return hash
  })
  await ui.locator("canvas.chart").click({ position: { x: 60, y: 32 } })
  assert.equal(await byId("status").innerText(), "HISTORY")
  await page.waitForTimeout(80)
  const past = await pixels()
  assert.ok(past)
  await byId("latest").click()
  await page.waitForTimeout(80)
  assert.notEqual(await pixels(), past)

  // The board itself follows the timeline: back to where the marbles were, and forward to where they are.
  const board = async () => {
    await page.waitForTimeout(80)
    return page.locator("article canvas").evaluate(canvas => canvas.toDataURL())
  }
  const scrub = to => byId("cursor").evaluate((slider, at) => {
    slider.value = slider[at]
    slider.dispatchEvent(new Event("input"))
  }, to)
  await byId("pause").click()
  const present = await board()
  assert.ok(await board() === present, "the marbles moved while paused")
  await scrub("min")
  const earlier = await board()
  assert.ok(earlier !== present, "the marbles did not go back")
  assert.ok(await board() === earlier, "the marbles moved on a held tick")
  await scrub("max")
  assert.ok(await board() === present, "the marbles did not return")
  await byId("latest").click()
  await mode("Frames")
  assert.match(await byId("content").innerText(), /Mean FPS/)
  assert.match(await byId("content").innerText(), /Display interval/)
  await mode("Memory")
  assert.match(await byId("content").innerText(), /Physics snapshots\s+\d+\.\d KiB/)
  await mode("Network")
  // A local session has no link of its own, so the counters it does have are the ones the timeline keeps.
  assert.match(await byId("content").innerText(), /Prediction lead\s+0/)
  assert.match(await byId("content").innerText(), /Rollbacks\s+0/)
  const ready = page.waitForEvent("download")
  await byId("report").click()
  const file = await ready
  assert.match(file.suggestedFilename(), /^PegDrop-\d+\.profile\.json$/)
  const json = await readFile(await file.path(), "utf8")
  const { ticks, frames, summary } = JSON.parse(json)
  assert.ok(ticks.length > 0 && ticks.length <= 240)
  assert.ok(frames.some(frame => frame.intervalMs > 0 && frame.drawMs >= 0))
  assert.ok(ticks.some(tick => tick.memory.bodies >= 59), "no solver bodies in the report")
  assert.ok(ticks.some(tick => tick.nodes.some(node => node.timings.some(s => s.name === "Collect"))))
  assert.ok(ticks.every(tick => tick.ms !== null), "a host tick was not measured")
  assert.equal(summary.sampleErrors, 0)
  assert.doesNotMatch(json, /model|randomSeed|packet":|vertices|checkpoint|Released/)
  await byId("collisions").click()
  assert.equal(await lines.count(), 0)
  await byId("collisions").click()
  await byId("close").click()
  assert.equal(await lines.count(), 0)
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("#burst").waitFor({ state: "detached" })
  assert.equal(await page.locator("#score").count(), 0)
  assert.equal(await page.locator("iframe").count(), 0)
  await page.close()

  const phone = await open(385, true)
  const inspector = phone.frameLocator("iframe")
  await phone.tap("#burst")
  await phone.tap("article canvas")
  await inspector.locator("#launcher").tap()
  await inspector.locator("#pause").tap()
  await inspector.locator(".chart").waitFor()
  for (const tab of ["Ticks", "Memory", "Frames", "Network"]) {
    await inspector.getByRole("button", { name: tab, exact: true }).tap()
    assert.ok(await inspector.locator("main").evaluate(el => el.scrollWidth === el.clientWidth))
    assert.ok(await inspector.locator("#content").evaluate(el => el.scrollWidth === el.clientWidth))
  }
  await inspector.locator("#clear").tap()
  await inspector.getByRole("button", { name: "Ticks", exact: true }).tap()
  assert.equal(await inspector.locator(".chart").count(), 0)
  await phone.close()
}, { from: import.meta.url })
