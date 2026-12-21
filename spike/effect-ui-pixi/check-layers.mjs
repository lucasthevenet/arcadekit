// Throwaway spike, round 4: drive the layered Wind Relay through check-overlay.mjs's flow and the same input rules.
// The stage stacks Pixi layers, then Html layers. Menus are Html views of the Pause and Results scenes.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir, readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { launch } from "./browser.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const html = await readFile(join(here, "dist", "layers.html"), "utf8")
await mkdir(join(here, "shots"), { recursive: true })

const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" })
  res.end(html)
}).listen(0)
const browser = await launch()
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1040, height: 400 } })
  page.setDefaultTimeout(8000)
  page.on("pageerror", e => errors.push(e.message))
  // Screenshots read pixels back, which the GL driver reports as a stall. Anything else is an error.
  page.on("console", m => { if (/ERROR|error/.test(m.text()) || m.type() === "error") errors.push(m.text()) })
  await page.goto(`http://127.0.0.1:${server.address().port}/`)

  const state = () => page.evaluate(() => window.arcade)
  const model = async name => (await state()).scenes.find(s => s.name === name)?.model
  const until = scene => page.waitForFunction(s => window.arcade?.scene === s, scene)
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const focused = () => page.evaluate(() => {
    const el = document.activeElement
    return el === document.body ? "body" : `${el.tagName.toLowerCase()} ${el.getAttribute("aria-label") ?? el.textContent}`
  })
  const viewport = page.locator("[data-arcade-viewport]")
  const shot = async name => {
    await settle()
    await viewport.screenshot({ path: join(here, "shots", name + ".png") })
  }
  const step = async label => {
    const s = await state()
    console.log(label.padEnd(26), s.scene.padEnd(8), "tick", String(s.tick).padStart(4), "input", JSON.stringify(s.input), "focus", await focused())
  }
  const chat = page.getByRole("textbox", { name: "Chat" })
  const paused = page.getByRole("dialog", { name: "Pause" })
  const results = page.getByRole("dialog", { name: "Results" })
  const layer = name => page.locator(`[data-arcade-layer="${name}"]`)
  const modals = page.locator("[data-arcade-modal]")
  const resume = page.getByRole("button", { name: "Continue" })

  await until("Lobby")
  await settle()
  // The overlay covers the canvas exactly, in logical pixels scaled by 2. Clicks off its controls land on the canvas.
  const geometry = await page.evaluate(() => {
    const canvas = document.querySelector("canvas").getBoundingClientRect()
    const overlay = document.querySelector("[data-arcade-overlay]").getBoundingClientRect()
    const hit = document.elementFromPoint(canvas.left + 200, canvas.top + 100)
    return { canvas: [canvas.left, canvas.top, canvas.width, canvas.height], overlay: [overlay.left, overlay.top, overlay.width, overlay.height], hit: hit.tagName }
  })
  assert.deepEqual(geometry.overlay, geometry.canvas, "the overlay is not sized to the canvas")
  assert.deepEqual(geometry.canvas.slice(2), [960, 320])
  assert.equal(geometry.hit, "CANVAS", "the overlay container takes pointer events")
  // Empty Html layers are absent: no chat in the lobby, and no modal to block input.
  assert.equal(await layer("chat").count(), 0)
  assert.equal(await modals.count(), 0)
  await step("lobby")

  // 1. From the lobby, start the race.
  await page.keyboard.press("Enter")
  await until("Race")
  await chat.waitFor()
  await step("race")
  const charges = (await model("Race")).charges
  assert.equal(charges, 2)
  assert.equal(await layer("chat").count(), 1)
  assert.equal(await modals.count(), 0, "an empty modal layer is on the page")

  // 2. Type into the chat. No key reaches the game: no boost, no pause.
  const before = (await state()).input
  await chat.click()
  await page.keyboard.type("a b p")
  await settle()
  assert.equal(await chat.inputValue(), "a b p")
  assert.equal((await model("Race")).charges, charges, "a typed space boosted")
  assert.equal((await model("WindRelay")).paused, false, "a typed p paused")
  assert.equal((await state()).scene, "Race")
  let input = (await state()).input
  assert.equal(input.overlay - before.overlay, 5, "the overlay did not see all five keys")
  assert.equal(input.game, before.game, "a key typed into the chat reached the game")
  await page.keyboard.press("Enter")
  await page.getByText("a b p", { exact: true }).waitFor()
  assert.equal(await chat.inputValue(), "")
  assert.equal((await state()).input.game, before.game)
  await step("typed 'a b p' + Enter")
  await shot("layers-race-chat")

  // 3. Click the canvas to leave the field, then P from the page pauses.
  await page.locator("canvas").click({ position: { x: 200, y: 100 } })
  assert.equal(await focused(), "body")
  await page.keyboard.press("KeyP")
  await until("Pause")
  await paused.waitFor()
  assert.equal(await paused.locator('[data-arcade-layer="menu"]').count(), 1, "the dialog is not the menu layer")
  assert.equal((await model("WindRelay")).paused, true)
  assert.equal((await state()).input.game, before.game + 1)
  await step("P")

  // 4. Space while the modal is open: blocked before the canvas, so no handler runs.
  input = (await state()).input
  await page.keyboard.press("Space")
  await settle()
  assert.equal((await model("Race")).charges, charges)
  assert.equal((await state()).input.modal, input.modal + 1, "the modal did not block Space")
  assert.equal((await state()).input.game, input.game, "Space reached the game under the modal")
  await step("Space under the modal")

  // 5. Keyboard only: Tab to Continue. The chat under the modal is inert, so focus skips it.
  const visited = []
  for (let i = 0; i < 6 && !(await resume.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab")
    visited.push(await focused())
  }
  assert.equal(await resume.count(), 1)
  assert.ok(await resume.evaluate(el => el === document.activeElement), "Tab never reached Continue: " + visited.join(", "))
  assert.ok(!visited.some(f => f.startsWith("input")), "Tab reached the chat under the modal")
  console.log("tab stops".padEnd(26), visited.join(" -> "))
  await shot("layers-pause")
  const pausedAt = (await model("Race")).distance
  await page.keyboard.press("Enter")
  await until("Race")
  await paused.waitFor({ state: "detached" })
  assert.equal((await model("WindRelay")).paused, false)
  assert.equal(await modals.count(), 0)
  // Continue is Pause's Resume. WindRelay heard it as Continue, through Scene.child's onEmit.
  assert.equal((await state()).scenes.some(s => s.name === "Pause"), false)
  await page.waitForFunction(d => window.arcade.scenes.find(s => s.name === "Race")?.model.distance > d, pausedAt)
  await step("Continue")

  // 6. Finish, then Back to lobby by mouse.
  await until("Results")
  await results.waitFor()
  const finished = await results.getByRole("heading").textContent()
  assert.match(finished, /^Finished in \d+ ticks$/)
  assert.equal(await chat.count(), 0)
  await step("results")
  await shot("layers-results")
  await page.getByRole("button", { name: "Back to lobby" }).click()
  await until("Lobby")
  await results.waitFor({ state: "detached" })
  assert.equal(await modals.count(), 0)
  assert.equal(await layer("chat").count(), 0)
  await step("Back to lobby")

  // One Pixi commit per animation frame for the whole run.
  const s = await state()
  console.log("pixi", JSON.stringify(s.surfaces))
  console.log("pixi commits per animation frame (count -> frames):", JSON.stringify(s.commitsPerFrame))
  assert.deepEqual(Object.keys(s.commitsPerFrame), ["1"], "a frame had zero or several Pixi commits")
  assert.equal(s.surfaces.length, 1)
  // The root's own count runs at most one ahead: the newest frame's commit is tallied on the next frame.
  const lead = s.surfaces[0].stats.commits - s.commitsPerFrame[1]
  assert.ok(lead === 0 || lead === 1, "the Pixi root was mounted more than once")
  const q = (xs, p) => [...xs].sort((a, b) => a - b)[Math.floor(p * xs.length)].toFixed(3)
  console.log("html commits seen at each pixi commit (count -> commits):", JSON.stringify(s.probe.htmlBeforePixi))
  // Both roots commit once per animation frame, HTML first. The one other entry is the Pixi root's mount.
  const html = Object.entries(s.probe.htmlBeforePixi).filter(([k]) => k !== "1")
  assert.ok(html.length <= 1 && html.every(([, n]) => n === 1), "an animation frame had zero or several HTML commits")
  assert.ok(s.probe.htmlBeforePixi[1] >= s.commitsPerFrame[1] - 1, "the HTML root did not commit before each Pixi commit")
  console.log(`html root, setProps to commit over ${s.probe.htmlMs.length} commits: p50 ${q(s.probe.htmlMs, 0.5)} ms p95 ${q(s.probe.htmlMs, 0.95)} ms`)
  assert.deepEqual(errors, [])
  console.log("layers ok: lobby -> race -> chat -> pause -> Tab, Continue -> results -> Back to lobby")
} finally {
  await browser.close()
  server.close()
}
