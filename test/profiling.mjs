import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { browserTest } from "./example-browser.mjs"

await browserTest("profiling", async open => {
  const page = await open(1150)
  const ui = page.frameLocator("iframe[title='Arcadekit inspector']")
  const byId = name => ui.locator("#" + name)
  const mode = name => ui.getByRole("button", { name, exact: true }).click()
  await ui.locator(".system", { hasText: "Rapier2D" }).waitFor()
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
  await mode("Frames")
  assert.match(await byId("content").innerText(), /Mean FPS/)
  assert.match(await byId("content").innerText(), /Display interval/)
  await mode("Memory")
  assert.match(await byId("content").innerText(), /Physics snapshots\s+\d+\.\d KiB/)
  await mode("Network")
  assert.match(await byId("content").innerText(), /Packets sent \/ received\s+[1-9]/)
  const ready = page.waitForEvent("download")
  await byId("report").click()
  const file = await ready
  assert.match(file.suggestedFilename(), /^PegDrop-\d+\.profile\.json$/)
  const json = await readFile(await file.path(), "utf8")
  const { ticks, frames, summary } = JSON.parse(json)
  assert.ok(ticks.length > 0 && ticks.length <= 240)
  assert.ok(frames.some(frame => frame.intervalMs > 0 && frame.drawMs >= 0))
  assert.ok(ticks.some(tick => tick.network.receivedBytes > 0 && tick.memory.bodies >= 59))
  assert.ok(ticks.some(tick => tick.scenes[0].systems.some(s => s.name === "Collect")))
  assert.equal(summary.sampleErrors, 0)
  assert.doesNotMatch(json, /model|randomSeed|packet":|vertices|checkpoint|Released/)
  await byId("collisions").click()
  assert.equal(await lines.count(), 0)
  await byId("collisions").click()
  await byId("close").click()
  assert.equal(await lines.count(), 0)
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
})

console.log("Peg Drop verified tick selection, colliders, memory, display frames, loopback traffic and JSON export on Chromium")
