import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Scope } from "effect"
import { Replay } from "arcadekit/replay"
import { browserTest, test } from "./example-browser.mjs"
import { listen, onlinePage } from "../examples/server/server-node.ts"
import { Rally } from "../examples/server/server.ts"

browserTest("server", async open => {
  const page = await open(385, true)
  await page.waitForSelector("#link[data-ready=true]")
  assert.equal(await page.locator("#link").textContent(), "In memory")
  const frame = () => page.locator("canvas").evaluate(canvas => canvas.toDataURL())
  const initial = await frame()
  await page.touchscreen.tap(80, 144)
  await page.waitForFunction(before => document.querySelector("canvas").toDataURL() !== before, initial)
  await page.tap("#start")
  await page.waitForFunction(() => document.querySelector("#start").disabled)
})

test("the live server enforces capacity and replays shared frames", async ({ browser }) => {
  const scope = Scope.makeUnsafe()
  const html = await onlinePage()
  const http = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html))
  const host = await Effect.runPromise(listen(http).pipe(Scope.provide(scope)))
  const recording = await Effect.runPromise(Replay.record(host).pipe(Scope.provide(scope)))
  try {
    http.listen(0, "127.0.0.1")
    await once(http, "listening")
    const errors = []
    async function open(width) {
      const page = await browser.newPage({ viewport: { width, height: 820 } })
      page.setDefaultTimeout(6000)
      const packets = []
      page.on("pageerror", error => errors.push(error))
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => packets.push(payload)))
      await page.goto("http://127.0.0.1:" + http.address().port + "/")
      return { page, packets }
    }
    const left = await open(1100)
    await left.page.waitForSelector("#link[data-ready=true]")
    assert.equal(await left.page.textContent("#link"), "WebSocket")
    assert.equal(await left.page.textContent("#right"), "CPU")
    const right = await open(390)
    await right.page.waitForSelector("#link[data-ready=true]")
    await left.page.waitForFunction(() => document.querySelector("#right").textContent === "Player 2")
    await right.page.waitForFunction(() => document.querySelector("#left").textContent === "Player 1")
    assert.equal(JSON.parse(left.packets[0]).player, "coral")
    assert.equal(JSON.parse(right.packets[0]).player, "blue")
    const extra = await open(760)
    await extra.page.waitForFunction(() => document.querySelector("strong").textContent === "Court full")
    await left.page.keyboard.down("ArrowUp")
    await left.page.keyboard.press("Space")
    for (const { page } of [left, right]) {
      await page.waitForFunction(() => document.querySelector("#coral").textContent === "1")
      assert.equal(await page.textContent("#blue"), "0")
    }
    await left.page.keyboard.up("ArrowUp")
    const state = await Effect.runPromise(host.read(s => s.confirmed))
    assert.equal(state.model.coral.score, 1)
    assert.ok(state.model.coral.y < 100)
    assert.equal(state.model.blue.y, 200)
    const peers = (await Effect.runPromise(host.stats)).peers
    assert.equal(peers.length, 2)
    assert.ok(peers.every(p => p.received > 30 && p.sent > 30))

    const frames = ({ packets }) => {
      assert.equal(JSON.parse(packets[1])._tag, "Snapshot")
      const received = new Map()
      for (const packet of packets.slice(2)) {
        const data = JSON.parse(packet)
        assert.equal(data._tag, "Frame")
        if (received.size) assert.ok(received.has(data.tick - 1))
        assert.ok(!received.has(data.tick))
        received.set(data.tick, packet)
      }
      return received
    }
    const a = frames(left), b = frames(right)
    const shared = [...a.keys()].filter(t => b.has(t))
    assert.ok(shared.length >= 30)
    for (const t of shared) assert.equal(a.get(t), b.get(t))
    const [tape, checkpoint] = Effect.runSync(Effect.all([recording.stop, host.checkpoint]))
    const verified = await Effect.runPromise(Replay.verify(Rally.scene, tape))
    assert.equal(verified.checkpoint, checkpoint)
    await right.page.close()
    await left.page.waitForFunction(() => document.querySelector("#right").textContent === "CPU")
    assert.equal((await Effect.runPromise(host.stats)).peers.length, 1)
    assert.deepEqual(errors, [])
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    http.close()
    http.closeAllConnections()
  }
})
