import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import { Effect } from "effect"
import { Game, Scene } from "arcadekit"
import { Rapier2D } from "arcadekit/physics2d"
import { Replay, Snapshot } from "arcadekit/replay"
import { settings } from "../examples/landing.ts"
import { Pause } from "../examples/relay.ts"
import { Rink } from "../examples/rink.ts"
import { drop } from "./replay.browser.ts"

const physics = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const match = yield* Game.open(yield* drop, {})
  const recorder = yield* Replay.record(match, { checkpointInterval: 15 })
  for (let i = 1; i <= 75; i++) {
    if (i === 42) yield* match.transition(Scene.push(Pause, {}, { below: "sleep" }))
    if (i === 47) yield* match.transition(Scene.pop())
    yield* match.step()
  }
  return { json: Replay.encode(yield* recorder.stop), hash: Snapshot.hash(yield* match.checkpoint) }
})).pipe(Effect.provide(Rapier2D.layer(settings))))

const bundle = await build({ entryPoints: ["test/replay.browser.ts"], bundle: true, write: false, globalName: "checks" })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
try {
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const replay = await page.evaluate(json => checks.verify(json), physics.json)
  assert.deepEqual(replay, { hash: physics.hash, model: { crossed: true, landed: true } })
  const rink = await page.evaluate(() => checks.record())
  const tape = await Effect.runPromise(Replay.decode(rink.json))
  const end = await Effect.runPromise(Replay.verify(Game.fromScene(Rink), tape))
  assert.equal(end.checkpoint, rink.checkpoint)
  assert.ok(end.state.model.x >= 180)
  assert.deepEqual(errors, [])
  console.log("Node to Chromium matched 75 Rapier ticks, Chromium to Node matched", end.tick, "keyboard ticks")
} finally {
  await browser.close()
}
