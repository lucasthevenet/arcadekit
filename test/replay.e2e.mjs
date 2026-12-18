import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { test } from "./example-browser.mjs"
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Replay, Snapshot } from "arcadekit/replay"
import { settings } from "../examples/landing.ts"
import { Continue, PauseRun } from "../examples/relay.ts"
import { Rink } from "../examples/rink.ts"
import { pausedLanding } from "./paused-landing.ts"

test("Node and Chromium exchange Rapier and keyboard recordings", async ({ browser }) => {
  const physics = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const game = yield* pausedLanding
    const match = yield* Session.open(game, {})
    const recorder = yield* Replay.record(match, { checkpointInterval: 15 })
    for (let i = 1; i <= 75; i++) {
      if (i === 42) yield* match.send(game, new PauseRun())
      if (i === 47) yield* match.send(game, new Continue())
      yield* match.step()
    }
    return { json: Replay.encode(yield* recorder.stop), hash: Snapshot.hash(yield* match.checkpoint) }
  })).pipe(Effect.provide(Rapier2D.layer(settings))))

  const bundle = await build({ entryPoints: ["test/replay.browser.ts"], bundle: true, write: false, globalName: "checks" })
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const replay = await page.evaluate(json => checks.verify(json), physics.json)
  assert.deepEqual(replay, { hash: physics.hash, model: { crossed: true, landed: true } })
  const rink = await page.evaluate(() => checks.record())
  const tape = await Effect.runPromise(Replay.decode(rink.json))
  const end = await Effect.runPromise(Replay.verify(Simulation.fromScene(Rink), tape))
  assert.equal(end.checkpoint, rink.checkpoint)
  assert.ok(end.state.model.x >= 180)
  assert.deepEqual(errors, [])
})
