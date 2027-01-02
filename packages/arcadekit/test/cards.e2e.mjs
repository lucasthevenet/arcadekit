import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Scope } from "effect"
import { browserTest, soon, test } from "./example-browser.mjs"
import { listen, onlinePage } from "./fixtures/cards/cards-node.ts"

/** Cards of one hand, as a page shows them. */
const hand = (page, slot) => page.locator(`[data-slot="${slot}"] button`).allTextContents()

browserTest("cards", async open => {
  // At home both hands are on this screen, from the same view that a room sends.
  const page = await open(700)
  await page.waitForSelector('[data-slot="1"] button')
  const [first] = await hand(page, 0), [second] = await hand(page, 1)
  await page.click(`[data-slot="0"] button >> nth=0`)
  await soon(async () => assert.equal(await page.textContent('[data-slot="0"] .down'), `You laid ${first}`))
  await page.click(`[data-slot="1"] button >> nth=0`)
  await soon(async () => assert.equal(await page.textContent("#trick"), `Last trick ${first} and ${second}`))
})

test("two players and a spectator play cards over WebSockets, and nobody is sent the hand of another", async ({ browser }) => {
  const scope = Scope.makeUnsafe()
  const html = await onlinePage()
  const http = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html))
  // Cards that no tick or other number in a packet can be taken for.
  const order = [5000101, 5000102, 5000103, 9000904, 9000905, 9000906, 5000107, 9000908, 5000109, 9000910, 5000111, 5000112]
  await Effect.runPromise(listen(http, order).pipe(Scope.provide(scope)))
  try {
    http.listen(0, "127.0.0.1")
    await once(http, "listening")
    const errors = []
    const open = async status => {
      const page = await browser.newPage({ viewport: { width: 700, height: 700 } }), packets = []
      page.setDefaultTimeout(8000)
      page.on("pageerror", error => errors.push(error))
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => packets.push(String(payload))))
      await page.goto(`http://127.0.0.1:${http.address().port}`)
      await soon(async () => assert.equal(await page.textContent("#status"), status))
      return { page, packets }
    }
    const ada = await open("Player 1"), bo = await open("Player 2"), watcher = await open("Watching")
    await soon(async () => assert.deepEqual(await hand(ada.page, 0), ["5000101", "5000102", "5000103"]))
    await soon(async () => assert.deepEqual(await hand(bo.page, 1), ["9000904", "9000905", "9000906"]))
    assert.equal(await watcher.page.locator("button").count(), 0)

    await bo.page.click("text=9000905")
    await ada.page.waitForSelector('[data-player="1"]:has-text("has laid a card")')
    await watcher.page.waitForSelector('[data-player="1"]:has-text("has laid a card")')
    assert.equal(await bo.page.textContent(".down"), "You laid 9000905")
    // The card is on the table, and only the page that laid it has been sent which one it is.
    assert.doesNotMatch(ada.packets.join(""), /9000\d\d\d/)
    assert.doesNotMatch(bo.packets.join(""), /5000\d\d\d/)
    assert.doesNotMatch(watcher.packets.join(""), /5000\d\d\d|9000\d\d\d/)

    await ada.page.click("text=5000102")
    for (const { page } of [ada, bo, watcher]) {
      await soon(async () => assert.equal(await page.textContent("#trick"), "Last trick 5000102 and 9000905"))
      assert.match(await page.textContent('[data-player="1"]'), /holds 3, is thinking, won 1/)
    }
    assert.deepEqual(await hand(ada.page, 0), ["5000101", "5000103", "5000107"])
    assert.deepEqual(await hand(bo.page, 1), ["9000904", "9000906", "9000908"])
    assert.doesNotMatch(ada.packets.join(""), /9000904|9000906|9000908/)
    assert.doesNotMatch(watcher.packets.join(""), /5000101|5000103|9000904|9000906|9000908/)
    for (const { packets } of [ada, bo, watcher]) assert.doesNotMatch(packets.join(""), /checkpoint|random|roster|frames|seed|order/)
    assert.deepEqual(errors, [])
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    http.close()
    http.closeAllConnections()
  }
})
