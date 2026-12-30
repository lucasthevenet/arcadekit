import { strict as assert } from "node:assert"
import { createServer } from "node:http"
import { once } from "node:events"
import { build } from "esbuild"
import { chromium } from "playwright"
import { chromiumPath } from "./chromium.ts"
import { soon, test } from "./example-browser.mjs"
import { Effect, Exit, Queue, Scope } from "effect"
import { Replay } from "arcadekit/replay"
import { TrackGame } from "./fixtures/multiplayer/multiplayer.ts"
import { many, openHost } from "./hosting.ts"

const players = ["0", "1"]

test("two clients reconcile out-of-order input with the authority and replay", async ({ browser }) => {
  const bundle = await build({
    entryPoints: ["packages/arcadekit/test/multiplayer.browser.ts"], bundle: true, write: false, globalName: "checks"
  })
  const scope = Scope.makeUnsafe()
  const run = effect => Effect.runPromise(effect.pipe(Scope.provide(scope)))
  const host = await run(openHost(many(TrackGame, { room: "browser", seats: 2, seed: 2026 }), { maxPlayers: 2, record: true }))
  const links = new Map()
  const waiting = new Map()
  const errors = []
  let rounds = 0

  // Test-only loopback transport. Both browsers predict four ticks while the authority runs three without them, then
  // gets their packets in reverse order and twice.
  const exchange = async () => {
    rounds++
    for (let i = 0; i < 3; i++) await run(host.advance())
    for (const [player, { packets }] of waiting) {
      for (const packet of [...packets.reverse(), packets[1]]) Queue.offerUnsafe(links.get(player).inbound, packet)
    }
    while (host.peers.some(peer => peer.received < rounds * 5)) await new Promise(resolve => setTimeout(resolve, 1))
    await run(host.advance())
    // Each link has a writer of its own, so the four commits land beside this loop.
    const commits = ({ outbound }) => outbound.filter(packet => JSON.parse(packet)._tag === "Commit").length
    while ([...links.values()].some(link => commits(link) < 4)) await new Promise(resolve => setTimeout(resolve, 1))
    for (const [player, { res }] of waiting) res.end(JSON.stringify(links.get(player).outbound.splice(0)))
    waiting.clear()
  }
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><body></body>")
      if (req.url.startsWith("/join/")) {
        const player = req.url.slice(6)
        const inbound = Effect.runSync(Queue.unbounded()), outbound = []
        links.set(player, { inbound, outbound })
        await run(host.serve(player, {
          receive: Queue.take(inbound), send: packet => Effect.sync(() => { outbound.push(packet) }), close: Effect.void
        }))
        while (outbound.length === 0) await new Promise(resolve => setTimeout(resolve, 1))
        return res.end(outbound.shift())
      }
      const player = req.url.slice(1)
      if (!players.includes(player) || req.method !== "POST") return res.writeHead(404).end()
      let text = ""
      for await (const chunk of req) text += chunk
      waiting.set(player, { packets: JSON.parse(text), res })
      if (waiting.size === 2) await exchange()
    } catch (error) {
      errors.push(error)
      for (const { res } of waiting.values()) res.writeHead(500).end()
      waiting.clear()
      if (!res.writableEnded) res.writeHead(500).end()
    }
  })
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const results = await Promise.all(players.map(async player => {
      const page = await browser.newPage()
      page.on("pageerror", error => errors.push(error))
      await page.goto("http://127.0.0.1:" + server.address().port)
      await page.addScriptTag({ content: bundle.outputFiles[0].text })
      return page.evaluate(player => checks.play(player), player)
    }))
    assert.deepEqual(errors, [])
    const expected = host.session.checkpoint()
    const recorded = host.session.recording()
    assert.equal(host.session.confirmed.tick, 60)
    assert.ok(host.session.progress().rollbacks > 0)
    for (const result of results) {
      assert.ok(result.rollbacks > 0)
      assert.equal(result.checkpoint, expected)
      const tape = await Effect.runPromise(Replay.decode(result.replay))
      assert.equal(Replay.diff(recorded, tape), undefined)
      await Effect.runPromise(Replay.verify(TrackGame, tape))
    }
  } finally {
    server.close()
    server.closeAllConnections()
    await Effect.runPromise(Scope.close(scope, Exit.void))
  }
})

const peers = test.extend({
  browser: async ({}, use) => {
    const browser = await chromium.launch({
      executablePath: chromiumPath,
      // Two pages of one machine find each other without multicast and without a network.
      args: ["--disable-features=WebRtcHideLocalIpsWithMdns", "--allow-loopback-in-peer-connection"]
    })
    try {
      await use(browser)
    } finally {
      await browser.close()
    }
  },
  pages: async ({ browser }, use) => {
    const bundle = await build({
      entryPoints: ["packages/arcadekit/test/webrtc.browser.ts"], bundle: true, write: false, globalName: "checks"
    })
    const invite = Promise.withResolvers(), answer = Promise.withResolvers()
    const problems = []
    const carry = (to, text) => {
      if (!/^\S+$/.test(text)) problems.push("Not one line: " + text)
      to.resolve(`\n  ${text} \n`)
    }
    const open = async () => {
      const page = await browser.newPage()
      page.on("pageerror", error => problems.push(error.message))
      page.on("request", request => problems.push(request.url()))
      return page
    }
    const host = await open(), guest = await open()
    await host.exposeFunction("exchange", text => {
      carry(invite, text)
      return answer.promise
    })
    await guest.exposeFunction("invited", () => invite.promise)
    await guest.exposeFunction("reply", text => carry(answer, text))
    for (const page of [host, guest]) await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await use({ host, guest })
    assert.deepEqual(problems, [])
  }
})

peers("two pages play one match over WebRTC, and a closed tab ends it for the other", async ({ pages: { host, guest } }) => {
  await Promise.all([host.evaluate(() => checks.play("host")), guest.evaluate(() => checks.play("guest"))])
  await Promise.all([host, guest].map(page => page.locator("#car-1").waitFor()))
  const cars = async () => {
    const [here, there] = await Promise.all([host, guest].map(page =>
      page.locator("output").allTextContents().then(all => all.map(Number))))
    assert.deepEqual(here, there)
    assert.equal(here.length, 2)
    return here
  }
  await soon(async () => assert.deepEqual(await cars(), [0, 0]))

  await host.keyboard.down("KeyA")
  await soon(async () => assert.ok(Number(await guest.locator("#car-0").textContent()) > 20))
  await host.keyboard.up("KeyA")
  const [reached] = await soon(async () => {
    const now = await cars()
    assert.equal(now[1], 0)
    return now
  })

  const furtherThanHostMoved = -reached - 60
  await guest.keyboard.down("KeyD")
  await soon(async () => assert.ok(Number(await host.locator("#car-1").textContent()) < furtherThanHostMoved))
  await guest.keyboard.up("KeyD")
  await soon(async () => {
    const [first, second] = await cars()
    assert.ok(first >= reached, `The guest moved the host's car to ${first}`)
    assert.ok(second < furtherThanHostMoved)
  })

  assert.equal(await guest.locator("#link").textContent(), "live")
  await host.close({ runBeforeUnload: true })
  await soon(async () => assert.equal(await guest.locator("#link").textContent(), "lost"))
})

peers("a WebRTC link carries text both ways and delivers all it was given before it closes", async ({ pages: { host, guest } }) => {
  const count = 200
  const [sent, received] = await Promise.all([
    host.evaluate(count => checks.sender(2000, count), count), guest.evaluate(count => checks.receiver(count), count)
  ])
  assert.deepEqual(sent, { heard: "from the guest", refused: "oversized" })
  assert.deepEqual(received, {
    heard: "from the host", bytes: [1, 0, 255], numbers: Array.from({ length: count }, (_, i) => i), ended: "closed"
  })
})

peers("a WebRTC link opens although each browser breaks its first connection", async ({ pages: { host, guest } }) => {
  for (const page of [host, guest]) await page.evaluate(() => checks.breakNextConnection())
  const [sent, received] = await Promise.all([
    host.evaluate(() => checks.sender(1_000, 200)), guest.evaluate(() => checks.receiver(200))
  ])
  assert.equal(sent.heard, "from the guest")
  assert.equal(received.heard, "from the host")
})

peers("a WebRTC link refuses a string it cannot read", async ({ pages: { guest } }) => {
  for (const text of ["", "not base64!", btoa("not a description")]) {
    assert.deepEqual(await guest.evaluate(text => checks.unreadable(text), text), {
      guest: "open", host: "open", answered: false
    })
  }
})
