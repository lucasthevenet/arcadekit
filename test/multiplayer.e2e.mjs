import { strict as assert } from "node:assert"
import { createServer } from "node:http"
import { once } from "node:events"
import { build } from "esbuild"
import { test } from "./example-browser.mjs"
import { Effect, Exit, Scope } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { Race } from "../examples/multiplayer/multiplayer.ts"

test("two clients reconcile out-of-order input with the authority and replay", async ({ browser }) => {
  const bundle = await build({ entryPoints: ["test/multiplayer.browser.ts"], bundle: true, write: false, globalName: "checks" })
  const scope = Scope.makeUnsafe()
  const host = await Effect.runPromise(Multiplayer.host(Race, {}, { match: "browser", seed: 2026 }).pipe(Scope.provide(scope)))
  const recorder = await Effect.runPromise(Replay.record(host).pipe(Scope.provide(scope)))
  const waiting = new Map()
  const errors = []

  // Test-only loopback transport. Both browsers predict four ticks while the authority waits for input.
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><body></body>")
      if (req.url.startsWith("/join/")) return res.end(Effect.runSync(host.snapshot(req.url.slice(6))))
      const player = req.url.slice(1)
      if (!Race.players.includes(player) || req.method !== "POST") return res.writeHead(404).end()
      let text = ""
      for await (const chunk of req) text += chunk
      waiting.set(player, { packets: JSON.parse(text), res })
      if (waiting.size < 2) return
      for (let i = 0; i < 4; i++) Effect.runSync(host.step())
      for (const name of Race.players) {
        for (const packet of waiting.get(name).packets.reverse()) Effect.runSync(host.receive(name, packet))
      }
      const frames = Array.from({ length: 4 }, () => Effect.runSync(host.confirm()))
      waiting.get("coral").res.end(JSON.stringify([frames[1], frames[3], frames[1], frames[0], frames[2]]))
      waiting.get("mint").res.end(JSON.stringify(frames.reverse()))
      waiting.clear()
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
    const results = await Promise.all(Race.players.map(async player => {
      const page = await browser.newPage()
      page.on("pageerror", error => errors.push(error))
      await page.goto("http://127.0.0.1:" + server.address().port)
      await page.addScriptTag({ content: bundle.outputFiles[0].text })
      const result = await page.evaluate(player => checks.play(player), player)
      assert.equal(await page.locator("iframe").count(), 0)
      return result
    }))
    assert.deepEqual(errors, [])
    const expected = Effect.runSync(host.checkpoint)
    const recorded = Effect.runSync(recorder.stop)
    assert.equal(recorded.endTick, 60)
    for (const result of results) {
      assert.ok(result.rollbacks > 0)
      assert.ok(result.inspector)
      assert.equal(result.checkpoint, expected)
      const tape = await Effect.runPromise(Replay.decode(result.replay))
      assert.equal(Replay.diff(recorded, tape), undefined)
      assert.equal((await Effect.runPromise(Replay.verify(Race.scene, tape))).checkpoint, expected)
    }
  } finally {
    server.close()
    server.closeAllConnections()
    await Effect.runPromise(Scope.close(scope, Exit.void))
  }
})
