import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright-core"
import { build } from "esbuild"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Replay } from "arcadekit/replay"

export async function browserTest(name, check) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" })
  try {
    const html = await readFile("dist/" + name + ".html", "utf8")
    const errors = []
    const open = async (width = 1060, hasTouch = false) => {
      const page = await browser.newPage({
        viewport: { width, height: 820 }, hasTouch, reducedMotion: hasTouch ? "reduce" : "no-preference"
      })
      page.setDefaultTimeout(5000)
      page.on("pageerror", e => errors.push(e.message))
      page.on("request", r => { if (/^https?:/.test(r.url())) errors.push(r.url()) })
      await page.setContent(html)
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), "Horizontal overflow at " + width)
      return page
    }
    await check(open)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

// Verify both an intermediate seek and full playback from a recording made in Node.
export async function checkReplay(page, name, exported, batches, seek) {
  const scene = (await import("../examples/" + name + ".ts"))[exported]
  const run = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const game = yield* Game.open(Game.fromScene(scene), {})
    const recorder = yield* Replay.record(game, { checkpointInterval: 4 })
    const checkpoints = []
    for (const actions of batches) {
      for (const action of actions) yield* game.send(action)
      const frame = yield* game.step()
      if (frame.state.tick === seek) checkpoints.push(yield* game.checkpoint)
    }
    checkpoints.push(yield* game.checkpoint)
    return { json: Replay.encode(yield* recorder.stop), checkpoints }
  })))
  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Game } from "arcadekit"
        import { Replay } from "arcadekit/replay"
        import { ${exported} as scene } from "./examples/${name}.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const tape = yield* Replay.decode(json)
          const game = Game.fromScene(scene)
          const mid = yield* Replay.seek(game, tape, ${seek})
          const end = yield* Replay.verify(game, tape)
          return [mid.checkpoint, end.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "testReplay", write: false
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => testReplay.verify(json), run.json), run.checkpoints)
}
