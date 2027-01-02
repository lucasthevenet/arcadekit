import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Option, Scope } from "effect"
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
  // Whoever watches has no station, so all that is left to see is the public chart.
  await page.tap("#switch")
  await page.waitForSelector('[data-role="spectator"]')
  assert.equal(await page.textContent("#status"), "Spectating")
  assert.equal(await page.textContent("#visible"), "1")
  assert.equal(await page.textContent("#target"), "Fleet")
  // Diving again takes the same station in the same survey, and this pilot still has what it had found.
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
  const room = await Effect.runPromise(listen(http).pipe(Scope.provide(scope)))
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
      // The room says on the link whom the page plays, and everything else it sends is a chart.
      const all = () => packets.map(packet => JSON.parse(packet))
      const charts = () => all().filter(packet => packet._tag !== "Link")
      const { mine } = all().findLast(packet => packet._tag === "Link")
      const [first] = charts()
      assert.equal(first._tag, "Full")
      return { page, packets, first, charts, mine }
    }
    const a = await open("amber", 1100), b = await open("aqua", 390), watch = await open("spectator", 750)
    assert.deepEqual([a, b, watch].map(({ mine }) => mine), [[{ seat: 0, player: "0" }], [{ seat: 0, player: "1" }], []])
    assert.equal(await a.page.textContent("#status"), "Amber pilot")
    assert.equal(await watch.page.textContent("#status"), "Spectating")
    // Each pilot is sent its own order and its own sonar: neither is told what the other is looking for or can see.
    const nodes = ({ first }, name) => first.add.filter(([, type]) => type === name)
    const orders = page => nodes(page, "OrderSync").map(([, , , , { target }]) => target)
    // The first pilot is there before the second one.
    assert.deepEqual([a, b, watch].map(page => nodes(page, "SubSync").map(([, , , mine]) => mine)), [[true], [false, true], [false, false]])
    assert.deepEqual([a, b, watch].map(orders), [["Starfish"], ["Scallop"], []])
    assert.equal(new Set([a.first.stream, b.first.stream, watch.first.stream]).size, 3)
    const finds = page => nodes(page, "FindSync").map(([, , , , { x, y }]) => [x, y])
    assert.notDeepEqual(finds(a), finds(b))
    assert.ok(finds(a).length > 0)
    assert.deepEqual(finds(watch), [])

    // One pilot collects a specimen. Its own progress is in its own packets and in nobody else's.
    await a.page.keyboard.down("ArrowRight")
    await a.page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
    await a.page.keyboard.up("ArrowRight")
    await b.page.waitForFunction(() => Number(document.querySelector("#visible").textContent) > 0)
    assert.equal(await b.page.textContent("#progress"), "0/5")
    const counts = page => page.charts().flatMap(({ add, put = [] }) => [...add.map(one => one[4]), ...put.map(one => one[1])])
      .flatMap(({ count }) => count ?? [])
    assert.ok(counts(a).includes(1))
    assert.ok(counts(b).every(count => count === 0))
    assert.deepEqual((await Effect.runPromise(room.members)).map(({ id, here }) => [id, here]), [["0", true], ["1", true]])

    // Every packet of every page has a view of the commit. The game itself never left the authority.
    for (const { packets, charts } of [a, b, watch]) {
      const frames = charts()
      assert.ok(frames.some(frame => frame._tag === "Delta"))
      assert.ok(frames.every(frame => frame._tag === "Full" || frame._tag === "Delta"))
      assert.doesNotMatch(packets.join(""), /checkpoint|cells|children|random|roster|players|frames|seed|Site|Specimen|Pilot|LanternReef/)
    }
    // A spectator is told the submarines and the scores, and nothing of either pilot's orders.
    assert.doesNotMatch(watch.packets.join(""), /target|count|Find|Starfish|Scallop|Pearl/)

    // The whole survey replays from the authority's own recording, down to the fingerprint of its last commit.
    const [tape, saved] = await Effect.runPromise(Effect.all([room.recording, room.save]))
    const end = await Effect.runPromise(Replay.run(ReefGame, Option.getOrThrow(tape)))
    assert.deepEqual(end.diverged, [])
    assert.equal(end.checkpoint, JSON.parse(saved).checkpoint)
    assert.deepEqual(errors, [])
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    http.close()
    http.closeAllConnections()
  }
})
