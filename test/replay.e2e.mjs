import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Replay } from "arcadekit/replay"
import { landing, settings } from "../examples/landing/landing.ts"
import { RinkLogic } from "../examples/rink/rink.ts"

test("Node and Chromium exchange Rapier and keyboard recordings", async ({ browser }) => {
  const physics = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { LandingLogic } = landing(yield* Rapier2D.make(settings))
    const session = Session.run(Session.local(LandingLogic), { record: true, checkpointInterval: 15 })
    for (let i = 1; i <= 75; i++) yield* session.tick()
    const json = Replay.encode(session.recording())
    const { hash } = yield* Replay.verify(LandingLogic, yield* Replay.decode(json))
    return { json, hash }
  })))

  const bundle = await build({ entryPoints: ["test/replay.browser.ts"], bundle: true, write: false, globalName: "checks" })
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const replay = await page.evaluate(json => checks.verify(json), physics.json)
  assert.deepEqual(replay, { hash: physics.hash, model: { crossed: true, landed: true } })
  const rink = await page.evaluate(() => checks.record())
  const tape = await Effect.runPromise(Replay.decode(rink.json))
  const end = await Effect.runPromise(Replay.verify(RinkLogic, tape))
  assert.equal(end.checkpoint, rink.checkpoint)
  assert.ok(end.state.nodes[0].model.x >= 180)
  assert.deepEqual(errors, [])
})
