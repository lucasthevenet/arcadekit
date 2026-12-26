import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Scope } from "effect"
import { Replay } from "arcadekit/replay"
import { browserTest, test } from "./example-browser.mjs"
import { listen, onlinePage } from "./fixtures/replication/replication-node.ts"
import { ReefGame } from "./fixtures/replication/replication.ts"

browserTest("replication", async open => {
  const page = await open(385, true)
  await page.waitForSelector('[data-role="amber"]')
  assert.equal(await page.textContent("#status"), "Amber pilot")
  // Dragging the sonar aims the submarine, which only the authority moves: the page is told where it ended up.
  const sea = await page.locator(".sea canvas").boundingBox()
  await page.mouse.move(sea.x + sea.width - 4, sea.y + sea.height / 2)
  await page.mouse.down()
  await page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
  await page.mouse.up()
  assert.notEqual(await page.textContent("#target"), "Starfish")
  // Watching is a dive that wants no station, so the room takes the seat back and sends the public chart instead.
  await page.tap("#switch")
  await page.waitForSelector('[data-role="spectator"]')
  assert.equal(await page.textContent("#status"), "Spectating")
  assert.equal(await page.textContent("#visible"), "1")
  assert.equal(await page.textContent("#target"), "Fleet")
  // Diving again takes the same seat back in the same survey, and this pilot still has what it had found.
  await page.tap("#switch")
  await page.waitForSelector('[data-role="amber"]')
  assert.equal(await page.textContent("#status"), "Amber pilot")
  assert.equal(await page.textContent("#progress"), "1/5")
  assert.notEqual(await page.textContent("#target"), "Fleet")
})

test("two pilots and a spectator are each told their own survey, and the authority replays it", async ({ browser }) => {
  const scope = Scope.makeUnsafe()
  const html = await onlinePage()
  const http = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html))
  const host = await Effect.runPromise(listen(http).pipe(Scope.provide(scope)))
  try {
    http.listen(0, "127.0.0.1")
    await once(http, "listening")
    const errors = []
    async function open(role, width) {
      const page = await browser.newPage({ viewport: { width, height: 820 } })
      page.setDefaultTimeout(8000)
      const packets = []
      page.on("pageerror", error => errors.push(error))
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => packets.push(payload)))
      await page.goto("http://127.0.0.1:" + http.address().port)
      await page.waitForSelector('[data-role="' + role + '"]')
      const first = JSON.parse(packets[1])
      assert.equal(first._tag, "Full")
      return { page, packets, first }
    }
    const a = await open("amber", 1100), b = await open("aqua", 390), watch = await open("spectator", 750)
    assert.equal(JSON.parse(a.packets[0]).player, "0")
    assert.equal(JSON.parse(b.packets[0]).player, "1")
    assert.equal(JSON.parse(watch.packets[0]).player, null)
    assert.equal(await a.page.textContent("#status"), "Amber pilot")
    assert.equal(await watch.page.textContent("#status"), "Spectating")
    // Each pilot is sent its own order and its own sonar: neither is told what the other is looking for or can see.
    assert.equal(a.first.owner.target, "Starfish")
    assert.equal(b.first.owner.target, "Scallop")
    assert.equal(new Set([a.first.stream, b.first.stream, watch.first.stream]).size, 3)
    const site = (page, id) => page.first.put.some(([row]) => row === id)
    assert.notDeepEqual(
      a.first.put.filter(([row]) => row.startsWith("site-")),
      b.first.put.filter(([row]) => row.startsWith("site-"))
    )
    assert.ok(a.first.put.some(([row]) => row.startsWith("site-")))
    assert.ok(!site(watch, "site-0"))

    // One pilot collects a specimen. Its own progress is in its own packets and in nobody else's.
    await a.page.keyboard.down("ArrowRight")
    await a.page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
    await a.page.keyboard.up("ArrowRight")
    await b.page.waitForFunction(() => Number(document.querySelector("#visible").textContent) > 0)
    assert.equal(await b.page.textContent("#progress"), "0/5")
    assert.ok(a.packets.slice(2).some(packet => JSON.parse(packet).owner?.count === 1))
    assert.ok(b.packets.slice(1).every(packet => (JSON.parse(packet).owner?.count ?? 0) === 0))
    assert.deepEqual(host.session.confirmed.roster, ["0", "1"])
    assert.equal(host.peers.filter(peer => peer.live).length, 3)
    assert.ok(host.peers.every(peer => peer.sent > 10))

    // Every packet of every page is a projection of the commit. The game itself never left the authority.
    for (const { packets } of [a, b, watch]) {
      const frames = packets.slice(1).map(packet => JSON.parse(packet))
      assert.ok(frames.some(frame => frame._tag === "Delta"))
      assert.ok(frames.every(frame => frame._tag === "Full" || frame._tag === "Delta"))
      assert.doesNotMatch(packets.slice(1).join(""), /checkpoint|cells|children|random|roster|players|frames|seed/)
    }
    // A spectator is told the submarines and the scores, and nothing of either pilot's orders.
    assert.doesNotMatch(watch.packets.slice(1).join(""), /owner|target|count|site-|Find/)

    // The whole survey replays from the authority's own recording, down to the fingerprint of its last commit.
    const tape = host.session.recording()
    const end = await Effect.runPromise(Replay.run(ReefGame, tape))
    assert.deepEqual(end.diverged, [])
    assert.equal(end.tick, host.session.confirmed.tick)
    assert.equal(end.checkpoint, host.session.checkpoint())
    assert.deepEqual(errors, [])
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    http.close()
    http.closeAllConnections()
  }
})
