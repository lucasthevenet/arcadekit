import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { parseArgs } from "node:util"
import { buildId, checkReport } from "./production/evidence.ts"
import { matrix } from "./production/matrix.mjs"

const { values } = parseArgs({ options: { target: { type: "string" }, seconds: { type: "string", default: "8" } } })
const seconds = Number(values.seconds)
assert.ok([8, 60, 300].includes(seconds), "Use --seconds 8, 60 or 300")
const html = await readFile("dist/validation.html")
const build = buildId(html.toString())
await matrix({
  name: "performance-" + seconds, target: values.target, timeout: seconds * 1000 + 75_000,
  files: new Map([["/", { type: "text/html", body: html }]]),
  async run({ page, origin, target, entry }) {
    await page.goto(origin)
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "The page overflows horizontally")
    await fits()
    const button = page.locator("#run")
    const board = page.locator("#board")
    const exported = async () => {
      const data = await page.locator("#export").evaluate(async el => (await fetch(el.href)).json())
      // Keep the measurements on disk even when an assertion below fails.
      entry.results = data
      return data
    }
    const start = async () => {
      await button.click()
      await page.waitForSelector("body[data-state=failed], #board[tabindex]:focus")
      if (await page.locator("body").getAttribute("data-state") === "failed") {
        assert.fail((await exported()).failures.join(", "))
      }
    }
    // A cancelled mount must leave its original canvas available for a new game.
    await start()
    await button.click()
    await page.waitForSelector("body[data-state=idle]")
    assert.ok(await board.evaluate(el => !el.hasAttribute("tabindex") && !el.style.touchAction))
    await page.locator(`input[value="${seconds}"]`).check()
    await start()
    if (target.device) {
      await board.tap({ position: { x: 64, y: 90 } })
      await page.waitForFunction(() => Number(document.querySelector("#inputs").textContent) > 0)
      const { width, height } = page.viewportSize()
      await page.setViewportSize({ width: height, height: width })
      await fits()
      await board.tap()
      await page.setViewportSize({ width, height })
      await fits()
    } else {
      await page.keyboard.press("Space")
      await page.waitForFunction(() => Number(document.querySelector("#inputs").textContent) > 0)
      await board.click()
    }
    await page.waitForSelector("body[data-state=passed], body[data-state=failed]", { timeout: seconds * 1000 + 20_000 })
    const evidence = await exported()
    const result = checkReport(evidence, build, seconds)
    assert.equal(evidence.webdriver, true)
    if (process.env.REQUIRE_WEBGL === "1") assert.equal(result.graphics, "Restored")
    assert.ok(result.inputs >= 2, "Missing input after a remount")
    assert.ok(evidence.pointers.includes(target.device ? "touch" : "mouse"))
    if (target.device) assert.ok(evidence.resizes >= 2 && evidence.rotations >= 2, "Missing landscape or portrait resize")
    assert.ok(await board.evaluate(el => !el.hasAttribute("tabindex") && !el.style.touchAction))
    assert.equal(await page.locator("#export").getAttribute("aria-disabled"), "false")
    const { ticks, fps, p95StepMs, dropped } = result.total
    return {
      summary: `${ticks} ticks · ${fps.toFixed(1)} FPS · ${p95StepMs.toFixed(2)} ms step p95 · ${dropped} dropped · ${result.graphics}`,
      ...evidence
    }
  }
})
