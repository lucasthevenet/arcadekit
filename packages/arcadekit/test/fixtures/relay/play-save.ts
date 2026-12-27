import { Console, Effect, Layer, Option, Schema } from "effect"
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Pad, PadKeys, Race } from "../race/race.ts"
import { DefaultKeys, Keys, Racing, RelayScreen, Results, WindRelay } from "./relay.ts"

// The race is the only part worth keeping. The menus around it are made again.
const Run = Save.define("run", {
  version: 1, schema: Schema.Struct({ runId: Schema.String, checkpoint: Schema.String })
})
const slot = "practice"

const pause = Effect.gen(function*() {
  const story = yield* Story.run(RelayScreen).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys)))
  yield* story.press(0, Keys.Confirm)
  yield* story.press(0, Pad.Boost)
  yield* story.press(0, Keys.Pause)
  yield* Console.log("Paused at race tick", (yield* story.look(Race, race => race.now))!.ticks)
  const checkpoint = Option.getOrThrow((yield* story.look(Racing, ({ match }) => match.checkpoint))!)
  return yield* Run.write({ slot, value: { runId: "practice", checkpoint }, expectedRevision: 0 })
})

const resume = Effect.gen(function*() {
  const saved = Option.getOrThrow(yield* Run.read(slot))
  const story = yield* Story.run(RelayScreen).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys)))
  yield* story.click(WindRelay, relay => relay.resume(saved.value))
  yield* story.tick(3)
  const race = story.look(Race, race => race.now)
  yield* Console.log("Restored at race tick", (yield* race)!.ticks)
  yield* story.press(0, Keys.Confirm)
  for (let now = yield* race; now; now = yield* race) {
    if (now.ticks === 40) yield* story.press(0, Pad.Boost)
    else yield* story.tick()
  }
  yield* Console.log("Finished in", yield* story.look(Results, ({ ticks }) => ticks), "race ticks")
})

// Each game closes before the next begins. The store spans both scopes.
const play = Effect.gen(function*() {
  yield* Console.log("Saved revision", yield* Effect.scoped(pause))
  yield* Effect.scoped(resume)
})

await Effect.runPromise(Effect.provide(play, Layer.merge(Save.memory, Canvas.layer)))
