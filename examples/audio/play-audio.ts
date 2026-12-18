import { Deferred, Effect, Layer } from "effect"
import { Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Cues, Practice } from "./cues.ts"
import { Boost, Race } from "../race/race.ts"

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
  const match = yield* Session.open(Practice, { runId: "headless" })
  for (let tick = 1; tick <= 76; tick++) {
    if (tick === 1 || tick === 31) yield* match.send(Race, new Boost())
    yield* match.step()
  }
  yield* Deferred.await(finished)
  yield* match.stop
  console.log("After stop", (yield* Audio.stats).voices, "voices and", (yield* Asset.stats).leases, "leases")
})

await Effect.runPromise(Effect.scoped(play).pipe(
  Effect.provide(Layer.merge(Asset.layer(), device)), Effect.timeout("5 seconds")
))
