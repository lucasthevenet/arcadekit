import assert from "node:assert/strict"
import { parseArgs } from "node:util"
import { build } from "esbuild"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay, Snapshot } from "arcadekit/replay"
import { Rink } from "../examples/rink.ts"
import { tabletop } from "./production.browser.ts"
import { matrix } from "./production/matrix.mjs"

const { values } = parseArgs({ options: { target: { type: "string" } } })
const expected = await tabletop()
const bundle = await build({
  entryPoints: ["test/production.browser.ts"], bundle: true, write: false, minify: true, globalName: "checks"
})

await matrix({
  name: "compatibility", target: values.target,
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
    assert.deepEqual(stack, [["Race", "paused", 1], ["Pause", "active", 0]])
    const conflict = await page.evaluate(() => checks.saves.compete())
    assert.deepEqual(conflict, ["2", "Conflict"])
    await page.reload()
    assert.deepEqual(await page.evaluate(() => checks.saves.restore()), stack)
    await page.evaluate(() => checks.saves.remove())

    const recording = await page.evaluate(() => checks.record())
    const tape = await Effect.runPromise(Replay.decode(recording.json))
    const end = await Effect.runPromise(Replay.verify(Game.fromScene(Rink), tape))
    assert.equal(end.checkpoint, recording.checkpoint)
    assert.ok(end.state.model.x >= 180)
    const board = await page.evaluate(() => checks.tabletop())
    assert.deepEqual(board, expected)
    return {
      summary: `${board.fallen} dominoes · 300 ticks · replay and IndexedDB recovery`,
      stack, conflict, tabletop: board, recording: { tick: end.tick, hash: Snapshot.hash(end.checkpoint) }
    }
  }
})
