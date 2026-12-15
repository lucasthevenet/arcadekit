import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { chromium } from "playwright-core"
import { Effect, Exit, Scope } from "effect"
import { Replay } from "arcadekit/replay"
import { browserTest } from "./example-browser.mjs"
import { listen, onlinePage } from "../examples/replication-node.ts"
import { Expedition } from "../examples/replication.ts"

await browserTest("replication", async open => {
  const page = await open(385, true)
  await page.waitForSelector('body[data-role="amber"]')
  assert.equal(await page.textContent("#link"), "In memory")
  const sea = await page.locator("#sea").boundingBox()
  await page.touchscreen.tap(sea.x + sea.width / 2 + 100 * sea.height / 480, sea.y + sea.height / 2)
  await page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
  assert.notEqual(await page.textContent("#target"), "Starfish")
  await page.tap("label")
  assert.equal(await page.isChecked("#smooth"), false)
  await page.tap("#switch")
  await page.waitForSelector('body[data-role="spectator"]')
  assert.equal(await page.textContent("#visible"), "2")
  assert.equal(await page.textContent("#target"), "Fleet")
  await page.tap("#switch")
  await page.waitForSelector('body[data-role="amber"]')
  assert.equal(await page.textContent("#progress"), "1/5")
  await page.waitForFunction(() => Number(document.querySelector("#delta").textContent) > 0)
})

const scope = Scope.makeUnsafe()
const html = await onlinePage()
const http = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html))
const host = await Effect.runPromise(listen(http).pipe(Scope.provide(scope)))
const recording = await Effect.runPromise(Replay.record(host).pipe(Scope.provide(scope)))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  http.listen(0, "127.0.0.1")
  await once(http, "listening")
  const errors = []
  async function open(role, width) {
    const page = await browser.newPage({ viewport: { width, height: 820 } })
    page.setDefaultTimeout(6500)
    const packets = []
    page.on("pageerror", error => errors.push(error))
    page.on("websocket", socket => socket.on("framereceived", ({ payload }) => packets.push(payload)))
    await page.goto("http://127.0.0.1:" + http.address().port)
    await page.waitForSelector('body[data-role="' + role + '"]')
    assert.equal(await page.textContent("#link"), "WebSocket")
    assert.equal(packets[0], role)
    const first = JSON.parse(packets[1])
    assert.equal(first._tag, "Full")
    return { page, packets, first }
  }
  const a = await open("amber", 1100), b = await open("aqua", 390), watch = await open("spectator", 750)
  assert.equal(a.first.owner.target, "Starfish")
  assert.equal(b.first.owner.target, "Scallop")
  assert.equal(new Set([a.first.stream, b.first.stream, watch.first.stream]).size, 3)
  assert.ok(a.first.put.some(([id]) => id === "site-0"))
  assert.ok(!b.first.put.some(([id]) => id === "site-0"))
  assert.ok(b.first.put.some(([id]) => id === "site-1"))
  assert.ok(!a.first.put.some(([id]) => id === "site-1"))
  await a.page.keyboard.down("ArrowRight")
  await a.page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
  await a.page.keyboard.up("ArrowRight")
  await b.page.waitForFunction(() => Number(document.querySelector("#delta").textContent) > 2)
  assert.equal(await b.page.textContent("#progress"), "0/5")
  const stats = await Effect.runPromise(host.stats)
  assert.equal(stats.spectators, 1)
  assert.equal(stats.peers.length, 2)
  for (const { packets } of [a, b, watch]) {
    const frames = packets.slice(1).map(packet => JSON.parse(packet))
    assert.ok(frames.some(frame => frame._tag === "Delta"))
    assert.ok(frames.every(frame => frame._tag === "Full" || frame._tag === "Delta"))
    assert.doesNotMatch(packets.join(""), /checkpoint|commands|sample|seed|previous/)
  }
  assert.doesNotMatch(watch.packets.join(""), /owner|target|count|site-|Find/)
  assert.ok(a.packets.slice(2).some(packet => JSON.parse(packet).owner?.count === 1))
  assert.ok(b.packets.slice(1).every(packet => (JSON.parse(packet).owner?.count ?? 0) === 0))
  const [tape, checkpoint] = Effect.runSync(Effect.all([recording.stop, host.checkpoint]))
  assert.equal((await Effect.runPromise(Replay.verify(Expedition.game, tape))).checkpoint, checkpoint)
  assert.deepEqual(errors, [])
  console.log("Lantern Reef passed offline touch, role switching, two WebSocket pilots, spectator privacy and replay.")
} finally {
  await browser.close()
  await Effect.runPromise(Scope.close(scope, Exit.void))
  http.close()
}
