/**
 * Wind Sprint without a browser: the page runs on the silent device and the trace prints what it would have played.
 *
 * `Story.run` is the host that needs no document, so it is also how a game checks its own sound in a script.
 */
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Cues, Pad, PadKeys, Sprint } from "./cues.ts"
import { PracticeView } from "./feedback-canvas.ts"

const device = Audio.silent({
  trace(event) {
    if (event._tag === "Start") console.log(event.url === Cues.finish.source.url ? "Finish chime" : "Boost tone")
  }
})

const play = Effect.gen(function*() {
  const story = yield* Story.run(PracticeView).pipe(Effect.provide(Input.layer(PadKeys)))
  for (let tick = 1; tick <= 120; tick++) {
    if (tick === 1 || tick === 31) yield* story.click(Sprint, Pad.Boost)
    yield* story.tick()
  }
})

// Closing the scope of the page stops everything that it played.
const report = Effect.gen(function*() {
  yield* Effect.scoped(play)
  console.log("After the page", (yield* Audio.stats).voices, "voices")
})

await Effect.runPromise(Effect.provide(report, [device, Canvas.layer]))
