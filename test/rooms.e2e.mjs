import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Scope } from "effect"
import { browserTest, test } from "./example-browser.mjs"
import { listen, onlinePage } from "../examples/rooms/rooms-node.ts"

browserTest("rooms", async open => {
  const p = await open(390, true)
  await p.tap("#solo")
  await p.waitForSelector("#trim:enabled")
  await p.tap("#trim")
  await p.waitForFunction(() => document.querySelector("#trim").textContent === "Sailing…")
  await p.tap("#drop")
  await p.waitForSelector("#resume:visible")
  await p.tap("#resume")
  await p.waitForSelector("#race:visible")
  assert.equal(await p.textContent("#status"), "Coral")
}, { keyboard: true })

test("matchmaking, invitations, spectator access and reconnection over WebSockets", async ({ browser }) => {
  const scope = Scope.makeUnsafe()
  const html = await onlinePage()
  const http = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html" }).end(html))
  const directory = await Effect.runPromise(listen(http).pipe(Scope.provide(scope)))
  try {
    http.listen(0, "127.0.0.1")
    await once(http, "listening")
    const root = "http://127.0.0.1:" + http.address().port + "/"
    const errors = []
    async function skipper(name, url = root, width = 900) {
      const page = await browser.newPage({ viewport: { width, height: 800 } })
      const messages = [], inputs = []
      page.on("pageerror", error => errors.push(error))
      page.on("websocket", ws => {
        ws.on("framereceived", ({ payload }) => messages.push(JSON.parse(payload)))
        ws.on("framesent", ({ payload }) => { if (payload.startsWith('{"_tag":"Input"')) inputs.push(payload) })
      })
      page.setDefaultTimeout(6500)
      await page.goto(url)
      await page.fill("#name", name)
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
      return { page, inputs, snapshots: () => messages.filter(m => m._tag === "Start"),
        frames: () => messages.filter(m => m._tag === "Commit") }
    }

    const a = await skipper("Jade")
    await a.page.click("#private")
    await a.page.waitForSelector("#invite:visible")
    const invitation = await a.page.locator("#invite").evaluate(a => a.href)
    const watch = await a.page.locator("#watch").evaluate(a => a.href)
    assert.notEqual(invitation, watch)
    assert.deepEqual(Effect.runSync(directory.list), [])
    const b = await skipper("River", invitation, 390)
    await b.page.click("#accept")
    await b.page.waitForSelector("#ready:visible")
    await a.page.waitForFunction(() => document.querySelector("#blue").textContent.includes("River"))
    assert.ok(!await a.page.isVisible("#invite"))
    await a.page.click("#ready")
    await b.page.click("#ready")
    await Promise.all([a, b].map(({ page }) => page.waitForSelector("#race:visible")))
    const c = await skipper("Willow", watch)
    await c.page.click("#accept")
    await c.page.waitForSelector("#race:visible")
    assert.equal(await c.page.textContent("#status"), "Spectator")
    assert.ok(!await c.page.isVisible("#trim"))
    const spare = await skipper("Spare", invitation)
    await spare.page.click("#accept")
    await spare.page.waitForFunction(() => document.querySelector("p").textContent.includes("used or expired"))
    // Each page has the controls of its own skipper, the second player's included.
    await Promise.all([a, b].map(({ page }) => page.waitForSelector("#trim:enabled")))
    await a.page.keyboard.press("Space")
    await a.page.waitForFunction(() => document.querySelector("#trim").textContent === "Sailing…")
    await c.page.waitForFunction(() => !document.querySelector("#coral").textContent.endsWith(" 0%"))
    const before = a.frames().at(-1).tick
    await a.page.click("#drop")
    await a.page.waitForSelector("#resume:visible")
    await b.page.waitForFunction(t => Number(document.querySelector("output")?.value.split(" ").at(-1)) > t + 10, before)
    await a.page.click("#resume")
    await a.page.waitForSelector("#race:visible")
    assert.equal(await a.page.textContent("#status"), "Coral")
    assert.equal(a.snapshots().length, 2)
    assert.equal(a.snapshots()[1].match, b.snapshots()[0].match)
    assert.equal(a.snapshots()[1].match, c.snapshots()[0].match)
    await a.page.waitForFunction(t => Number(document.querySelector("output")?.value.split(" ").at(-1)) > t + 22, before)
    const common = a.frames().filter(frame => frame.tick > before && c.frames().some(m => m.tick === frame.tick))
    assert.ok(common.length >= 5)
    for (const frame of common.slice(0, 5)) {
      assert.deepEqual(frame, b.frames().find(m => m.tick === frame.tick))
      assert.deepEqual(frame, c.frames().find(m => m.tick === frame.tick))
    }
    assert.ok(a.inputs.length && b.inputs.length)
    assert.equal(c.inputs.length, 0)

    const x = await skipper("Rowan"), y = await skipper("Lee")
    await x.page.click("#quick")
    await x.page.waitForSelector("#ready:visible")
    await y.page.click("#quick")
    await x.page.waitForFunction(() => document.querySelector("#blue").textContent.includes("Lee"))
    assert.equal(Effect.runSync(directory.list).length, 1)
    await y.page.click("#leave")
    await x.page.waitForFunction(() => document.querySelector("#blue").textContent === "Open seat")
    assert.deepEqual(errors, [])
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    http.close()
    http.closeAllConnections()
  }
})
