import { strict as assert } from "node:assert"
import { browserTest, soon } from "./example-browser.mjs"

browserTest("input", async open => {
  const page = await open(780, true)
  await page.getByRole("button", { name: "Start run" }).waitFor()
  await page.keyboard.press("Space")
  await page.getByRole("button", { name: "Pause", exact: true }).click()
  await page.getByRole("button", { name: "Resume" }).waitFor()

  // Each seat steers with its own keys, and one key starts the run for both.
  await page.keyboard.press("Space")
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor()
  // A quarter of a second of steering puts each ship on the first gap, 1.8 units of travel per second.
  await page.keyboard.down("KeyA")
  await page.keyboard.down("ArrowLeft")
  await page.waitForTimeout(250)
  await page.keyboard.up("KeyA")
  await page.keyboard.up("ArrowLeft")
  await page.waitForFunction(() =>
    document.getElementById("coral").textContent === "01" && document.getElementById("mint").textContent === "01")

  // One click hands each seat the other one's keys, which is two bindings of the node above the page.
  await page.getByRole("button", { name: "Swap keys" }).click()
  await page.waitForFunction(() => document.getElementById("left").textContent === "ArrowLeft/ArrowRight Axis 0")
  assert.equal(await page.locator("#right").textContent(), "A/D Axis 0")

  // The seat goes mute while it waits, and whatever it presses becomes the key that starts the run.
  await page.getByRole("button", { name: "Change the start key" }).click()
  await page.waitForFunction(() => document.getElementById("start").textContent === "Press a key")
  await page.keyboard.press("KeyP")
  await page.waitForFunction(() => document.getElementById("start").textContent === "P")
  // The button still has the focus, and now that no action uses Space the browser would press the button with it. So
  // these keys go to the track. The bar only fills while the run goes on, which shows that Space did not pause it.
  const track = page.locator("[data-arcadekit-surface]")
  const filled = () => page.evaluate(() => parseFloat(document.getElementById("progress").style.width))
  await track.press("Space")
  const before = await filled()
  await soon(async () => assert.ok(await filled() > before + 1, "Space still pauses the run"))
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor()
  await track.press("KeyP")
  await page.getByRole("button", { name: "Resume" }).waitFor()

  await page.setViewportSize({ width: 390, height: 730 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
})
