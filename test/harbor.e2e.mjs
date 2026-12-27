import { strict as assert } from "node:assert"
import { browserTest } from "./example-browser.mjs"

/** The local tier in a real browser: start a race, pause it, rebind a seat and resume. */
browserTest("harbor", async open => {
  const page = await open()
  await page.locator(".title h1").waitFor()
  assert.equal(await page.locator(".menu li[data-at='on']").textContent(), "> New race")

  // Settings from the title screen, so the rebinding screen works before a race exists.
  await page.keyboard.press("ArrowDown")
  await page.locator(".menu li[data-item='Settings'][data-at='on']").waitFor()
  await page.keyboard.press("Enter")
  await page.locator(".settings").waitFor()
  assert.equal(await page.locator(".settings[data-seat='0'] tr[data-action='Ui.Up'] td").textContent(), "ArrowUp Pad 12")
  await page.keyboard.press("Backspace") // Done
  await page.locator(".settings").waitFor({ state: "detached" })

  // Start the race. Its view places one hud per seat and the pause listener.
  await page.keyboard.press("ArrowUp")
  await page.locator(".menu li[data-item='New race'][data-at='on']").waitFor()
  await page.keyboard.press("Enter")
  await page.locator(".race").waitFor()
  await page.locator(".hud").nth(1).waitFor()
  assert.equal(await page.locator(".hud").count(), 2)
  await page.locator(".countdown").waitFor()

  // Pause, open settings from the pause menu, rebind seat 0's Ui.Up, then resume.
  await page.keyboard.press("Escape")
  await page.locator(".pause[data-open='yes']").waitFor()
  await page.keyboard.press("ArrowDown")
  await page.locator(".pause .menu li[data-item='Settings'][data-at='on']").waitFor()
  await page.keyboard.press("Enter")
  await page.locator(".pause .settings").waitFor()
  await page.keyboard.press("Enter") // listen for Ui.Up on the seat that paused
  await page.locator(".settings[data-seat='0'] tr[data-action='Ui.Up'] td:text('Press a key...')").waitFor()
  await page.keyboard.press("KeyQ")
  const bound = page.locator(".settings[data-seat='0'] tr[data-action='Ui.Up'] td")
  await bound.filter({ hasText: /^Q$/ }).waitFor()
  assert.equal(await bound.textContent(), "Q")
  // It is the screen of one seat, and says nothing of the other one.
  assert.equal(await page.locator(".settings tr[data-action='Ui.Up'] td").count(), 1)

  await page.keyboard.press("Backspace") // leave settings
  await page.locator(".pause .settings").waitFor({ state: "detached" })
  await page.keyboard.press("KeyQ") // the new binding moves the pause menu back to Resume
  await page.locator(".pause .menu li[data-item='Resume'][data-at='on']").waitFor()
  await page.keyboard.press("Enter")
  await page.locator(".pause[data-open='yes']").waitFor({ state: "detached" })
  await page.locator(".hud .boost").first().click()
  // The race got the laps the app asked for, through the session it selected.
  await page.locator(".hud .lap", { hasText: /^Lap 1\/3$/ }).first().waitFor()
})
