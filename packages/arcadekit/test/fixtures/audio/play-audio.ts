/**
 * Wind Sprint without a browser: the page runs on the silent device and the trace prints what it would have played.
 *
 * `Story.run` is the host that needs no document, so it is also how a game checks its own sound in a script.
 */
import { Deferred, Effect, Layer } from "effect"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Cues, Pad, PadKeys, Sprint } from "./cues.ts"
import { PracticeView } from "./feedback-canvas.ts"

const finished = Deferred.makeUnsafe<void>()
const device = Audio.silent({
  trace(event) {
    if (event._tag !== "Play") return
    const finish = event.url === Cues.finish.source.url
    console.log(finish ? "Finish chime" : "Boost tone")
    if (finish) Deferred.doneUnsafe(finished, Effect.void)
  }
})

const play = Effect.gen(function*() {
  const story = yield* Story.run(PracticeView).pipe(Effect.provide(Input.layer(PadKeys)))
  for (let tick = 1; tick <= 120; tick++) {
    if (tick === 1 || tick === 31) yield* story.click(Sprint, Pad.Boost)
    yield* story.tick()
  }
  yield* Deferred.await(finished)
})

// Closing the page's scope retires every voice and every lease the cues took.
const report = Effect.gen(function*() {
  yield* Effect.scoped(play)
  console.log("After the page", (yield* Audio.stats).voices, "voices and", (yield* Asset.stats).leases, "leases")
})

await Effect.runPromise(report.pipe(
  Effect.provide(Layer.mergeAll(Asset.layer(), device, Canvas.layer)), Effect.timeout("5 seconds")
))
