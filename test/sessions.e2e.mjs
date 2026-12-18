import assert from "node:assert/strict"
import { browserTest } from "./example-browser.mjs"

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
  const instance = () => page.getAttribute("canvas", "data-instance")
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
  await search("race")
  await boost(1)
  await page.click("#cancel")
  await stage("practice")
  await search("race")
  await stage("join")
  await page.click("#cancel")
  await stage("practice")
  assert.equal(await instance(), original)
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
    const joined = await instance()
    assert.notEqual(joined, before)
    await boost(1)
    await page.click("#" + action)
    await arena("training")
    assert.equal(Number(await instance()), Number(joined) + 1)
    assert.equal(await page.textContent("#score"), "0 boosts")
    assert.equal(await page.getAttribute("body", "data-party"), "mint")
    if (action === "drop") assert.match(await page.textContent("#status"), /Connection lost/)
  }
  await page.click("#end")
  await stage("ended")
  assert.equal(await page.getAttribute("body", "data-party"), null)
  assert.equal(await page.getAttribute("canvas", "tabindex"), null)
  const tick = await page.getAttribute("canvas", "data-tick")
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.getAttribute("canvas", "data-tick"), tick)
})
