import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright"
import { beforeAll, test as base, vi } from "vitest"
import { chromiumPath } from "./chromium.ts"
import { build } from "esbuild"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"

// These tests need control over complete pages, including navigation, workers and multiple clients.
export const test = base.extend({
  chromium: [async ({}, use) => {
    const browser = await chromium.launch({ executablePath: chromiumPath })
    try {
      await use(browser)
    } finally {
      await browser.close()
    }
  }, { scope: "worker" }],
  /** The browser of the worker. Its pages close with the test, so no game plays on beside the next one. */
  browser: async ({ chromium }, use) => {
    try {
      await use(chromium)
    } finally {
      await Promise.all(chromium.contexts().map(context => context.close()))
    }
  }
})

/** Build the page of a fixture. A test of another package passes its own `import.meta.url` to use its own fixtures. */
export async function buildExample(name, from = import.meta.url) {
  await import(new URL(`./fixtures/${name}/play-${name}.mjs`, from).href)
  return readFile("dist/" + name + ".html", "utf8")
}

/** Retry a check until it holds. A page answers an input on its next committed tick, not inside the event. */
export const soon = check => vi.waitFor(check, { timeout: 5000, interval: 20 })

/** Tab still walks the page: a game takes the keys it plays with and leaves the rest to the browser. */
export async function tabs(page) {
  await page.waitForSelector("button:enabled")
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab")
    if (await page.evaluate(() => document.activeElement.tagName === "BUTTON")) return
  }
  assert.fail("Tab never reached a button")
}

/**
 * `keyboard` also checks that Tab still reaches the page's buttons, so only the examples that have buttons ask for it.
 */
export function browserTest(name, check, { keyboard = false, from } = {}) {
  let html
  beforeAll(async () => { html = await buildExample(name, from) })
  test(name + " standalone game", async ({ browser }) => {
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
    if (keyboard) await tabs(await open())
    assert.deepEqual(errors, [])
  })
}

/**
 * Replay a session recorded from a tree in the page's own engine, and check that it lands where Node did.
 *
 * `drive` runs the headless tree and answers with the session's recording; `logic` names the export the recording
 * is of. The page replays it twice, once seeking to `seek` and once to the end, so a kernel that differs between
 * Chromium and Node shows up as two unequal checkpoints.
 */
export async function checkSessionReplay(page, name, logic, drive, seek) {
  const json = await Effect.runPromise(Effect.scoped(drive))
  const expected = await Effect.runPromise(Effect.gen(function*() {
    const program = (yield* Effect.promise(() => import("./fixtures/" + name + "/" + name + ".ts")))[logic]
    const read = yield* Replay.decode(json)
    const mid = yield* Replay.run(program, read, { at: seek, seek: true })
    const end = yield* Replay.run(program, read)
    assert.deepEqual(end.diverged, [], "the recording diverged from its own fingerprints")
    return [mid.checkpoint, end.checkpoint]
  }))
  const bundle = await build({
    stdin: {
      contents: `import { Effect } from "effect"
        import { Replay } from "arcadekit/replay"
        import { ${logic} as program } from "./packages/arcadekit/test/fixtures/${name}/${name}.ts"
        export const verify = json => Effect.runPromise(Effect.gen(function*() {
          const read = yield* Replay.decode(json)
          const mid = yield* Replay.run(program, read, { at: ${seek}, seek: true })
          const end = yield* Replay.run(program, read)
          if (end.diverged.length) throw new Error("diverged at " + end.diverged)
          return [mid.checkpoint, end.checkpoint]
        }))`,
      resolveDir: process.cwd()
    },
    bundle: true, globalName: "testReplay", write: false
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.deepEqual(await page.evaluate(json => testReplay.verify(json), json), expected)
}

/** The recording of a session played from what its player pressed, one batch a tick, for `checkSessionReplay`. */
export const played = (logic, batches, options = {}) => Effect.gen(function*() {
  const game = yield* Session.run(logic, { ...options, record: true, checkpointInterval: 4 })
  for (const presses of batches) {
    for (const input of presses) game.press("0", input)
    yield* game.tick()
  }
  return Replay.encode(game.recording())
})
