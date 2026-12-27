import assert from "node:assert/strict"
import { build } from "esbuild"
import { browserTest, test } from "./example-browser.mjs"

test("a view module pulls in presentation code and a headless simulation module does not", async () => {
  const { metafile } = await build({
    entryPoints: ["packages/arcadekit/test/fixtures/rally/rally.ts", "packages/arcadekit/test/fixtures/rally/rally-track.ts", "packages/arcadekit/test/fixtures/pong/court.ts"],
    platform: "neutral", format: "esm", bundle: true, metafile: true, outdir: "dist", write: false
  })
  for (const output of Object.values(metafile.outputs)) {
    const fromView = output.entryPoint.endsWith("-track.ts") || output.entryPoint.endsWith("/court.ts")
    const ui = Object.keys(output.inputs).filter(file => /\/(?:dist|src)\/(?:ui|browser)\//.test(file))
    if (fromView) assert.ok(ui.length > 0, output.entryPoint)
    else assert.deepEqual(ui, [], output.entryPoint)
  }
})

browserTest("pong", async open => {
  const page = await open(430, true)
  await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.tick) > 2)
  await page.tap("canvas")
  await page.keyboard.press("Space")
  await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.tick) > 12)
  assert.match(await page.textContent("#score"), /You \d+.*CPU \d+/)
})

browserTest("rally", async open => {
  const page = await open()
  const stage = value => page.waitForFunction(stage => document.body.dataset.stage === stage, value)
  const arena = value => page.waitForSelector("canvas[data-map='" + value + "']")
  // The page names a surface after the node that it shows, so a new practice reads as a new path.
  const instance = () => page.getAttribute("[data-arcadekit-surface]", "data-node")
  const lap = () => page.getAttribute(".arena", "data-lap")
  /** The match is over once the page has started the practice that follows it. */
  const lapped = n => page.waitForFunction(n => Number(document.querySelector(".arena").dataset.lap) === n, n)
  const boost = async n => {
    await page.click("canvas")
    await page.waitForFunction(n => document.querySelector("#score").textContent === n + " boosts", n)
  }
  const search = async mode => {
    await page.selectOption("#scenario", mode)
    await page.click("#play")
    await stage("search")
  }
  await arena("training")
  const original = await instance()
  const training = await page.locator("canvas").elementHandle()
  await search("race")
  await boost(1)
  await page.click("#cancel")
  await stage("practice")
  await search("race")
  await stage("join")
  await page.click("#cancel")
  await stage("practice")
  assert.equal(await instance(), original)
  assert.ok(await training.evaluate(c => c === document.querySelector("canvas")))
  await search("queue-error")
  await stage("practice")
  assert.match(await page.textContent("#status"), /Queue unavailable/)
  await search("bad-snapshot")
  await stage("join")
  await boost(2)
  await stage("practice")
  assert.match(await page.textContent("#status"), /Snapshot rejected/)
  assert.equal(await instance(), original)

  for (const action of ["leave", "drop"]) {
    const before = await instance()
    await search("race")
    await arena("circuit")
    assert.equal(await page.locator("canvas").count(), 1)
    assert.equal(await page.textContent("output"), "Match · Circuit")
    const joined = await instance()
    assert.notEqual(joined, before)
    const laps = Number(await lap())
    await boost(1)
    await page.click("#" + action)
    await lapped(laps + 1)
    await arena("training")
    assert.notEqual(await instance(), joined)
    assert.equal(await page.textContent("#score"), "0 boosts")
    assert.equal(await page.getAttribute("body", "data-party"), "mint")
    if (action === "drop") assert.match(await page.textContent("#status"), /Connection lost/)
  }
  await page.click("#end")
  await stage("ended")
  assert.equal(await page.locator("#end").isDisabled(), true)
  assert.equal(await page.locator("#scenario").isDisabled(), true)
  assert.match(await page.textContent("#status"), /Run ended/)
  assert.equal(await page.getAttribute("body", "data-party"), null)
  assert.equal(await page.locator("canvas").count(), 0)
  assert.equal(await page.locator("#game button").count(), 0)
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("#scenario").waitFor({ state: "detached" })
  assert.equal(await page.getAttribute("body", "data-stage"), null)
})
