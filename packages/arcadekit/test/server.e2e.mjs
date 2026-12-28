import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Option, Scope } from "effect"
import { Replay } from "arcadekit/replay"
import { browserTest, test } from "./example-browser.mjs"
import { listen, onlinePage } from "./fixtures/server/server-node.ts"
import { CourtGame } from "./fixtures/server/server.ts"

browserTest("server", async open => {
  const page = await open(385, true)
  await page.waitForSelector("#link[data-ready=true]")
  // With no server in the page's meta tag the page picks a local session, so the match runs here alone.
  assert.equal(await page.locator("#link").textContent(), "On this page")
  const frame = () => page.locator("canvas").evaluate(canvas => canvas.toDataURL())
  const initial = await frame()
  // Dragging the court aims the paddle: the pointer follows a zone of the surface, with a finger or with a mouse.
  const box = await page.locator("canvas").boundingBox()
  await page.mouse.move(box.x + 60, box.y + box.height * 0.8)
  await page.mouse.down()
  await page.waitForFunction(before => document.querySelector("canvas").toDataURL() !== before, initial)
  await page.mouse.up()
  await page.tap("#start")
  await page.waitForFunction(() => document.querySelector("#start").disabled)
  await page.waitForFunction(() => document.querySelector("#start").textContent.startsWith("Rally"))
})

/** Poll until the confirmed match satisfies `ready`, the way a browser test waits for the DOM. */
const until = async (room, ready, what) => {
  for (let i = 0; i < 120; i++) {
    if (await Effect.runPromise(room.read(ready))) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail(what)
}

/** The players of the match who have somebody at the controls. */
const here = async room => (await Effect.runPromise(room.members)).filter(({ here }) => here).map(({ id }) => id)

/** The tick the page is showing, which stands still while the page is hidden. */
const shown = page => page.locator("output").textContent().then(text => Number(text.match(/\d+$/)[0]))

test("two pages share one court over a WebSocket", async ({ browser }) => {
  const scope = Scope.makeUnsafe()
  const html = await onlinePage()
  const http = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html))
  const room = await Effect.runPromise(listen(http).pipe(Scope.provide(scope)))
  const context = await browser.newContext({ viewport: { width: 1100, height: 820 } })
  try {
    http.listen(0, "127.0.0.1")
    await once(http, "listening")
    const errors = []
    async function open() {
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      const packets = []
      page.on("pageerror", error => errors.push(error))
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => packets.push(payload)))
      await page.goto("http://127.0.0.1:" + http.address().port + "/")
      await page.waitForSelector("#link[data-ready=true]")
      return { page, packets }
    }
    const left = await open()
    assert.equal(await left.page.textContent("#link"), "WebSocket")
    // The match starts with one member, so the court plays the far side until the room admits a second.
    assert.equal(await left.page.textContent("#right"), "CPU")
    const right = await open()
    await left.page.waitForFunction(() => document.querySelector("#right").textContent === "Player 2")
    await right.page.waitForFunction(() => document.querySelector("#left").textContent === "Player 1")
    // The page is in the room before the tick that gives it the paddle.
    await right.page.waitForFunction(() => document.querySelector("#right").textContent === "You")
    // The first packet of a page is the match itself, with the player that each of its seats has.
    const mine = ({ packets }) => JSON.parse(packets[0]).mine
    assert.deepEqual(mine(left), [{ seat: 0, player: "0" }])
    assert.deepEqual(mine(right), [{ seat: 0, player: "1" }])

    // A third page finds both paddles taken and watches the match instead.
    const extra = await open()
    assert.equal(await extra.page.textContent("#link"), "Watching")
    assert.deepEqual(mine(extra), [])
    await extra.page.close()

    // Each page has the arrows of its own paddle, the second player's included.
    for (const { page } of [left, right]) assert.equal(await page.locator("#up:visible").count(), 1)

    // Both players hold a control and one serves. Every page sees the same confirmed score.
    await left.page.keyboard.down("ArrowUp")
    await right.page.keyboard.down("ArrowDown")
    await left.page.keyboard.press("Space")
    const score = page =>
      page.evaluate(() =>
        document.querySelector("#coral").textContent + "/" + document.querySelector("#blue").textContent
      )
    for (const { page } of [left, right]) {
      await page.waitForFunction(() => document.querySelector("#start").textContent.startsWith("Rally"))
    }
    const apart = court => Effect.map(Effect.all([court.paddle("coral"), court.paddle("blue")]), ([coral, blue]) =>
      coral < 200 && blue > 200)
    await until(room, apart, "both pages moved their own paddle")
    await left.page.keyboard.up("ArrowUp")
    await right.page.keyboard.up("ArrowDown")
    assert.deepEqual(await here(room), ["0", "1"])

    // One page goes away for five seconds. Its clock stops, the room goes on, and the page is current when it returns.
    // The tick that was running when the page went away may still be drawn, so the clock is read two frames later.
    await left.page.evaluate(async () => {
      Object.defineProperty(document, "hidden", { get: () => true, configurable: true })
      for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(resolve))
    })
    const away = await shown(left.page)
    await new Promise(resolve => setTimeout(resolve, 5000))
    assert.equal(await shown(left.page), away, "a hidden page runs no ticks of its own")
    await left.page.evaluate(() => Reflect.deleteProperty(document, "hidden"))
    await left.page.waitForFunction(
      before => Number(document.querySelector("output").textContent.match(/\d+$/)[0]) > before + 100,
      away
    )
    // Two pages are read one after the other, so a point scored between the reads shows on one of them first.
    let scores = []
    for (let i = 0; i < 40 && (i === 0 || scores[0] !== scores[1]); i++) {
      scores = [await score(left.page), await score(right.page)]
    }
    assert.equal(scores[0], scores[1])
    assert.deepEqual(await here(room), ["0", "1"])

    // Every commit either page received for the same tick is the same packet, because both read one match.
    const frames = ({ packets }) => {
      assert.equal(JSON.parse(packets[0])._tag, "Start")
      const received = new Map()
      for (const packet of packets.slice(1)) {
        const data = JSON.parse(packet)
        // The room says on the link whom the seats play, whenever that changes.
        if (data._tag === "Link") continue
        assert.equal(data._tag, "Commit")
        if (received.size) assert.ok(received.has(data.tick - 1), "a gap at tick " + data.tick)
        assert.ok(!received.has(data.tick))
        received.set(data.tick, packet)
      }
      return received
    }
    const a = frames(left), b = frames(right)
    const shared = [...a.keys()].filter(tick => b.has(tick))
    assert.ok(shared.length >= 30)
    for (const tick of shared) assert.equal(a.get(tick), b.get(tick))

    // One page closes: its seat is released, the court takes that side back, and the other page plays on.
    await right.page.close()
    await left.page.waitForFunction(() => document.querySelector("#right").textContent === "CPU")
    const alone = await shown(left.page)
    await left.page.waitForFunction(
      before => Number(document.querySelector("output").textContent.match(/\d+$/)[0]) > before + 5,
      alone
    )
    assert.deepEqual(await here(room), ["0"])

    // The whole match replays from the server's own recording, down to the fingerprint of its last commit.
    const [tape, saved] = await Effect.runPromise(Effect.all([room.recording, room.save]))
    const end = await Effect.runPromise(Replay.run(CourtGame, Option.getOrThrow(tape)))
    assert.deepEqual(end.diverged, [])
    assert.equal(end.checkpoint, JSON.parse(saved).checkpoint)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
    await Effect.runPromise(Scope.close(scope, Exit.void))
    http.close()
    http.closeAllConnections()
  }
})
