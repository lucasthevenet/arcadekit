import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { browserTest } from "./example-browser.mjs"

browserTest("worker", async open => {
  const page = await open(390, true)
  const check = async mode => {
    await page.waitForFunction(() => document.querySelector("output").value.includes("Tick"))
    assert.equal(await page.textContent("aside"), "Worker simulation + " + mode)
    await page.locator("canvas").tap()
    await page.waitForFunction(() => document.querySelector("output").value.endsWith("1 turn"))
    await page.click("#pause")
    await page.waitForTimeout(120)
    const paused = await page.textContent("output")
    await page.waitForTimeout(120)
    assert.equal(await page.textContent("output"), paused)
    await page.click("#pause")
    await page.waitForFunction(p => document.querySelector("output").value !== p, paused)
  }
  await check("OffscreenCanvas")
  const worker = await build({ entryPoints: ["examples/worker/worker-thread.ts"], bundle: true, write: false, minify: true })
  const checkBundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "ts", contents: `
      import { Effect } from "effect"
      import { WorkerHost } from "arcadekit/worker"
      import { Current, Turn } from "./examples/worker/worker.ts"
      export const verify = url => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
        const host = yield* WorkerHost.open(Current, new Worker(url), { props: {} })
        let state = Current.initial({}), frame = host.initial
        for (let i = 0; i < 60; i++) {
          const batch = { input: { dive: i < 20 ? -1 : .5 }, messages: i % 13 ? [] : [new Turn()] }
          const local = Current.step(state, batch)
          const prior = frame.buffer
          frame = yield* host.step(batch, prior)
          if (prior.byteLength || JSON.stringify(frame.events) !== JSON.stringify(local.events)) return false
          state = local.state
        }
        return Current.checkpoint(state) === (yield* host.checkpoint)
      })))
    ` }, bundle: true, minify: true, globalName: "parity", write: false
  })
  await page.addScriptTag({ content: checkBundle.outputFiles[0].text })
  assert.ok(await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }))
    try { return await parity.verify(url) } finally { URL.revokeObjectURL(url) }
  }, worker.outputFiles[0].text))
  await page.goto("about:blank")
  const html = await readFile("dist/worker.html", "utf8")
  await page.setContent(html.replace("<script>", "<script>delete HTMLCanvasElement.prototype.transferControlToOffscreen;"))
  await check("Canvas")
  assert.ok(await page.evaluate(() => document.querySelector("canvas").getContext("2d").getImageData(1,1,1,1).data[3] === 255))
})
