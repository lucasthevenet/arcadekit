import assert from "node:assert/strict"
import { build } from "esbuild"
import { Effect } from "effect"

import { Replay, Snapshot } from "arcadekit/replay"
import { RinkGame } from "../packages/arcadekit/test/fixtures/rink/rink.ts"
import { crowd } from "../packages/arcadekit/test/avoidance.browser.ts"
import { expected as land } from "../packages/arcadekit/test/land.browser.ts"
import { expected as noise } from "../packages/arcadekit/test/noise.browser.ts"
import { tabletop } from "./production.browser.ts"
import { matrix } from "./production/matrix.mjs"
import "./production/jolt.mjs"

const expected = await tabletop(), walked = crowd()
const bundle = await build({
  entryPoints: ["test/production.browser.ts"], bundle: true, write: false, minify: true, globalName: "checks"
})

matrix({
  name: "compatibility",
  files: new Map([
    ["/", { type: "text/html", body: '<meta name="viewport" content="width=device-width"><body><script src="/checks.js"></script>' }],
    ["/checks.js", { type: "text/javascript", body: bundle.outputFiles[0].contents }]
  ]),
  async run({ page, origin }) {
    await page.goto(origin)
    const saved = await page.evaluate(() => checks.saves.create())
    assert.equal(saved, 1)
    await page.reload()
    const stack = await page.evaluate(() => checks.saves.restore())
    assert.deepEqual(stack, { screens: ["Racing", "PauseMenu"], held: true })
    const conflict = await page.evaluate(() => checks.saves.compete())
    assert.deepEqual(conflict, ["2", "Conflict"])
    await page.reload()
    assert.deepEqual(await page.evaluate(() => checks.saves.restore()), stack)
    await page.evaluate(() => checks.saves.remove())

    const recording = await page.evaluate(() => checks.record())
    const tape = await Effect.runPromise(Replay.decode(recording.json))
    const end = await Effect.runPromise(Replay.verify(RinkGame, tape))
    assert.equal(end.checkpoint, recording.checkpoint)
    assert.ok(end.read(rink => rink.x) >= 180)
    const board = await page.evaluate(() => checks.tabletop())
    assert.deepEqual(board, expected)
    assert.deepEqual(await page.evaluate(() => checks.noise()), noise)
    assert.deepEqual(await page.evaluate(() => checks.land()), land)
    assert.equal(walked.arrived, 24)
    assert.deepEqual(await page.evaluate(() => checks.crowd()), walked)
    return {
      summary: `${board.fallen} dominoes · 300 ticks · the bits of noise, of land and of a crowd · replay and IndexedDB recovery`,
      stack, conflict, tabletop: board, recording: { tick: end.state.tick, hash: Snapshot.hash(end.checkpoint) }
    }
  }
})
