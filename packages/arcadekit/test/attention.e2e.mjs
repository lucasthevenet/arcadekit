// Real tabs of Chromium. Playwright tells each page that it is seen and has the focus, unless it joins a browser that
// already runs and is asked to leave its pages alone.
import { strict as assert } from "node:assert"
import { once } from "node:events"
import { createServer } from "node:http"
import { Effect, Exit, Scope } from "effect"
import { chromium } from "playwright"
import { beforeAll, test as base } from "vitest"
import { chromiumPath } from "./chromium.ts"
import { buildExample, soon } from "./example-browser.mjs"
import { serve } from "./fixtures/attention/attention-node.ts"

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const free = async () => {
  const taken = createServer().listen(0, "127.0.0.1")
  await once(taken, "listening")
  const { port } = taken.address()
  await new Promise(resolve => taken.close(resolve))
  return port
}

let html
beforeAll(async () => { html = await buildExample("attention") })

const test = base.extend({
  /** Two tabs of one window, and what the page of the game is served from. */
  tabs: async ({}, use) => {
    const port = await free(), browser = await chromium.launch({ executablePath: chromiumPath, args: ["--remote-debugging-port=" + port] })
    const http = createServer((_, answer) => answer.writeHead(200, { "Content-Type": "text/html" }).end(html)), scope = Scope.makeUnsafe()
    try {
      const room = await Effect.runPromise(serve(http).pipe(Scope.provide(scope)))
      http.listen(0, "127.0.0.1")
      await once(http, "listening")
      const context = (await chromium.connectOverCDP("http://127.0.0.1:" + port, { noDefaults: true })).contexts()[0]
      const other = await context.newPage()
      const open = async (host = "", inFront = true) => {
        const page = await context.newPage()
        await (inFront ? page : other).bringToFront()
        await page.goto("http://127.0.0.1:" + http.address().port + "/?host=" + host)
        if (inFront) await soon(async () => assert.ok((await seen(page)).tick > 20))
        return page
      }
      await use({ open, other, room })
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void))
      await browser.close()
      http.close()
    }
  }
})
const seen = page => page.evaluate(() => ({ ...window.seen, ...window.told }))
const hidden = page => page.waitForFunction(() => document.hidden, undefined, { polling: 20 })
const shown = page => page.waitForFunction(() => !document.hidden && document.hasFocus(), undefined, { polling: 20 })

test("another tab opens the menu at once, and the match stands still until the player closes it", async ({ tabs: { open, other } }) => {
  const page = await open()
  await other.bringToFront()
  await hidden(page)
  const gone = await seen(page)
  assert.deepEqual(gone.inEvent, [2], "two last ticks, inside of the event")
  // The focus goes first. When a frame falls in between, the player leaves twice, and there is one menu.
  assert.ok(gone.away === 1 || gone.away === 2)
  assert.deepEqual([gone.menus, gone.visible, gone.focused], [1, false, false])
  await wait(300)
  assert.equal((await seen(page)).tick, gone.tick, "a hidden page runs no other tick")

  await page.bringToFront()
  await shown(page)
  await soon(async () => assert.ok((await seen(page)).tick > gone.tick + 20))
  const back = await seen(page)
  assert.deepEqual([back.away, back.menus, back.visible, back.focused, back.match], [gone.away, 1, true, true, gone.match])
  await page.getByText("Go on").click()
  await soon(async () => assert.ok((await seen(page)).match > gone.match + 10))
  assert.equal((await seen(page)).listeners, gone.listeners, "a frame leaves no listener behind")

  // A frame of the page takes the focus of the window, and the player is still there.
  const { match } = await seen(page)
  await page.frameLocator("iframe").locator("input").focus()
  await soon(async () => assert.ok((await seen(page)).match > match + 20))
  const inside = await seen(page)
  assert.deepEqual([inside.away, inside.focused], [gone.away, true])
})

test("what the game saves as they leave is there after the tab is closed", async ({ tabs: { open } }) => {
  const page = await open()
  await page.evaluate(() => localStorage.clear())
  const { match } = await seen(page)
  await page.close({ runBeforeUnload: true })
  const next = await open()
  assert.ok(Number(await next.evaluate(() => localStorage.getItem("saved"))) >= match)
})

test("a page that opens in the background opens no menu, and plays once it is seen", async ({ tabs: { open } }) => {
  const page = await open("", false)
  await soon(async () => assert.equal((await seen(page)).tick, 1))
  await wait(300)
  const waits = await seen(page)
  assert.deepEqual([waits.tick, waits.visible, waits.focused, waits.menus], [1, false, false, 0])
  await page.bringToFront()
  await soon(async () => assert.ok((await seen(page)).match > 20))
  const plays = await seen(page)
  assert.deepEqual([plays.away, plays.menus, plays.visible, plays.focused], [0, 0, true, true])
})

test("a page that got no last ticks hears of it when the player is back, before its match goes on", async ({ tabs: { open, other } }) => {
  const page = await open("bare")
  await other.bringToFront()
  await hidden(page)
  const gone = await seen(page)
  assert.deepEqual([gone.inEvent, gone.menus], [[0], 0])
  await page.bringToFront()
  await soon(async () => assert.ok((await seen(page)).tick > gone.tick + 20))
  const back = await seen(page)
  assert.deepEqual([back.away, back.menus, back.match], [1, 1, gone.match])
})

test("a room waits for a player whose page is hidden", async ({ tabs: { open, other, room } }) => {
  const page = await open("room"), tick = () => Effect.runPromise(room.read(count => count.ticks))
  await soon(async () => assert.ok((await seen(page)).match > 20))
  await other.bringToFront()
  await hidden(page)
  // The room names a tick up to a window ahead, and plays on to it.
  await wait(800)
  const stands = await tick()
  await wait(1000)
  assert.equal(await tick(), stands)
  await page.bringToFront()
  await soon(async () => assert.notEqual((await seen(page)).paused, undefined))
  await page.getByText("Go on").click()
  await soon(async () => assert.ok(await tick() > stands + 20))
})
