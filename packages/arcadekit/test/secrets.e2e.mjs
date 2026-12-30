import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Option, Scope } from "effect"
import { Replay } from "arcadekit/replay"
import { browserTest, test } from "./example-browser.mjs"
import { listen, onlinePage } from "./fixtures/secrets/secrets-node.ts"
import { ReefGame } from "./fixtures/secrets/secrets.ts"

browserTest("secrets", async open => {
  const page = await open(385, true)
  await page.waitForSelector('[data-role="amber"]')
  assert.equal(await page.textContent("#status"), "Amber pilot")
  // Dragging the sonar aims the submarine.
  const sea = await page.locator(".sea canvas").boundingBox()
  await page.mouse.move(sea.x + sea.width - 4, sea.y + sea.height / 2)
  await page.mouse.down()
  await page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
  await page.mouse.up()
  assert.notEqual(await page.textContent("#target"), "Starfish")
  // Whoever watches has no station, so all that is left to see is what everybody may know.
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

test("two pilots and a spectator each see what they may know, and the room replays it", async ({ browser }) => {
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
      return { page, packets }
    }
    const a = await open("amber", 1100), b = await open("aqua", 390), watch = await open("spectator", 750)
    assert.equal(await a.page.textContent("#status"), "Amber pilot")
    assert.equal(await watch.page.textContent("#status"), "Spectating")
    // Each pilot has an order of its own, and whoever watches has none.
    assert.deepEqual(await Promise.all([a, b, watch].map(({ page }) => page.textContent("#target"))), ["Starfish", "Scallop", "Fleet"])
    const visible = async ({ page }) => Number(await page.textContent("#visible"))
    // Two submarines, and the specimens that the sonar of this page reaches.
    assert.equal(await visible(watch), 2)
    for (const pilot of [a, b]) {
      const seen = await visible(pilot)
      assert.ok(seen > 2 && seen < 20, `sees ${seen}`)
    }

    // One pilot collects a specimen, and only its own page hears how far it is.
    await a.page.keyboard.down("ArrowRight")
    await a.page.waitForFunction(() => document.querySelector("#progress").textContent === "1/5")
    await a.page.keyboard.up("ArrowRight")
    assert.equal(await b.page.textContent("#progress"), "0/5")
    assert.deepEqual((await Effect.runPromise(room.members)).map(({ id, here }) => [id, here]), [["0", true], ["1", true]])

    // What is on the wire is what a page may know, whatever it shows. The match itself never leaves the room.
    const said = ({ packets }) => packets.map(packet => packet.toString("latin1")).join("")
    for (const one of [a, b, watch]) {
      assert.ok(one.packets.length > 10)
      assert.doesNotMatch(said(one), /checkpoint|seed|random/)
    }
    assert.match(said(a), /Starfish/)
    assert.doesNotMatch(said(watch), /Starfish|Scallop|Pearl/)

    // The whole survey replays from the recording of the room, down to the fingerprint of its last commit.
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
