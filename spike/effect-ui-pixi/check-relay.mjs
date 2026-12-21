// Throwaway spike: drive relay end to end in headless Chromium and screenshot every state.
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir, readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { launch } from "./browser.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const html = await readFile(join(here, "dist", "relay.html"), "utf8")
await mkdir(join(here, "shots"), { recursive: true })

// Cross-origin isolation gives performance.now() 5 us resolution for the frame timings.
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" })
  res.end(html)
}).listen(0)
const browser = await launch()
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 560, height: 240 } })
  page.setDefaultTimeout(8000)
  page.on("pageerror", e => errors.push(e.message))
  // Screenshots read pixels back, which the GL driver reports as a stall. Anything else is an error.
  page.on("console", m => { if (/ERROR|error/.test(m.text()) || m.type() === "error") errors.push(m.text()) })
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  const state = () => page.evaluate(() => window.relay)
  const until = scene => page.waitForFunction(s => window.relay?.scene === s, scene)
  // Wait for two frames so the screenshot holds the frame after the transition.
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const pixels = {}
  const shot = async name => {
    await settle()
    const buffer = await page.locator("canvas").screenshot({ path: join(here, "shots", name + ".png") })
    pixels[name] = buffer
    const s = await state()
    console.log(name.padEnd(10), s.scene.padEnd(8), "tick", String(s.tick).padStart(4), "pixi nodes", s.nodes, JSON.stringify(s.stats))
  }

  await until("Lobby")
  await shot("lobby")

  await page.keyboard.press("Enter")
  await until("Race")
  await page.keyboard.press("Space")
  await page.waitForFunction(() => window.relay.tick > 20)
  await shot("race")

  await page.keyboard.press("KeyP")
  await until("Pause")
  const pausedAt = (await state()).tick
  await shot("pause")
  await page.waitForTimeout(300)
  await shot("pause2")

  await page.keyboard.press("Enter")
  await until("Race")
  await shot("resumed")

  await until("Results")
  await shot("results")

  await page.keyboard.press("Enter")
  await until("Lobby")
  await shot("home")

  // Every state differs from the one before it. The two pause shots are the same frame.
  const order = ["lobby", "race", "pause", "resumed", "results", "home"]
  for (let i = 1; i < order.length; i++) {
    assert.notDeepEqual(pixels[order[i]], pixels[order[i - 1]], order[i] + " looks like " + order[i - 1])
  }
  assert.deepEqual(pixels.pause, pixels.pause2, "the paused race kept moving")
  assert.deepEqual(pixels.home, pixels.lobby, "returning home did not restore the lobby")
  assert.ok(pausedAt > 20)
  assert.deepEqual(errors, [])
  const t = await page.evaluate(() => window.relayTimings)
  const q = (xs, p) => [...xs].sort((a, b) => a - b)[Math.floor(p * xs.length)].toFixed(3)
  console.log(`relay frames ${t.view.length}: view+diff+commit p50 ${q(t.view, 0.5)} ms p95 ${q(t.view, 0.95)} ms, render p50 ${q(t.render, 0.5)} ms p95 ${q(t.render, 0.95)} ms`)
  // Render on commit: count the flushes that ran between consecutive animation frames.
  const perFrame = (await state()).commitsPerFrame
  console.log("commits per animation frame (count -> frames):", JSON.stringify(perFrame))
  console.log("relay ok: lobby -> race -> pause -> resume -> results -> lobby")
} finally {
  await browser.close()
  server.close()
}
