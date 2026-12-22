import { strict as assert } from "node:assert"
import { createServer } from "node:http"
import { once } from "node:events"
import { build } from "esbuild"
import { test } from "./example-browser.mjs"
import { Effect, Exit, Queue, Scope } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Replay } from "arcadekit/replay"
import { TrackLogic } from "../examples/multiplayer/multiplayer.ts"

const wire = { match: "browser", signature: "race/1", maxPlayers: 2 }
const players = ["0", "1"]

test("two clients reconcile out-of-order input with the authority and replay", async ({ browser }) => {
  const bundle = await build({
    entryPoints: ["test/multiplayer.browser.ts"], bundle: true, write: false, globalName: "checks"
  })
  const scope = Scope.makeUnsafe()
  const run = effect => Effect.runPromise(effect.pipe(Scope.provide(scope)))
  const host = await run(SessionHost.host(Session.online(TrackLogic, { room: "browser", seats: 2, seed: 2026 }), {
    ...wire, record: true
  }))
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
    while ([...links.values()].some(link => link.outbound.length < 4)) await new Promise(resolve => setTimeout(resolve, 1))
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
        const seat = await run(host.admit({ player }))
        await run(seat.serve({
          receive: Queue.take(inbound), send: packet => Effect.sync(() => { outbound.push(packet) }), close: Effect.void
        }))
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
      const tape = await Effect.runPromise(Replay.decodeSession(result.replay))
      assert.equal(Replay.diffSession(recorded, tape), undefined)
      await Effect.runPromise(Replay.verifySession(TrackLogic, tape))
    }
  } finally {
    server.close()
    server.closeAllConnections()
    await Effect.runPromise(Scope.close(scope, Exit.void))
  }
})
