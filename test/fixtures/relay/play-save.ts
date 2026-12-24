import { Console, Effect, Option, Schema } from "effect"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Pad, Race } from "../race/race.ts"
import { RelayScreen } from "./relay-canvas.ts"
import { Keys, Results, Resume, WindRelay } from "./relay.ts"

// The race is the only part worth keeping. The menus around it are rebuilt from the model.
const Run = Save.define("run", {
  version: 1, schema: Schema.Struct({ runId: Schema.String, checkpoint: Schema.String })
})
const slot = "practice"

const pause = Effect.gen(function*() {
  const story = yield* Story.run(RelayScreen, { actions: [Keys, Pad] })
  yield* story.press(0, Keys.Confirm)
  yield* story.press(0, Pad.Boost)
  yield* story.press(0, Keys.Pause)
  yield* Console.log("Paused at race tick", (yield* story.model(Race))!.ticks)
  const checkpoint = (yield* story.checkpoint(Race))!
  return yield* Run.write({ slot, value: { runId: "practice", checkpoint }, expectedRevision: 0 })
})

const resume = Effect.gen(function*() {
  const saved = Option.getOrThrow(yield* Run.read(slot))
  const story = yield* Story.run(RelayScreen, { actions: [Keys, Pad] })
  yield* story.send(WindRelay, new Resume(saved.value))
  yield* story.tick(3)
  yield* Console.log("Restored at race tick", (yield* story.model(Race))!.ticks)
  yield* story.press(0, Keys.Confirm)
  for (let race = yield* story.model(Race); race; race = yield* story.model(Race)) {
    if (race.ticks === 40) yield* story.press(0, Pad.Boost)
    else yield* story.tick()
  }
  const { ticks } = (yield* story.view(Results))!.props as { readonly ticks: number }
  yield* Console.log("Finished in", ticks, "race ticks")
})

// Each game closes before the next begins. The store spans both scopes.
const play = Effect.gen(function*() {
  yield* Console.log("Saved revision", yield* Effect.scoped(pause))
  yield* Effect.scoped(resume)
})

await Effect.runPromise(Effect.provide(play, Save.memory))
