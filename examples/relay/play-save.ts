import { Console, Effect, Option, Schema } from "effect"
import { Session } from "arcadekit"
import { Save } from "arcadekit/save"
import { Boost, Race } from "../race/race.ts"
import { Continue, PauseRun, WindRelay, Start } from "./relay.ts"

const Run = Save.define("run", { version: 1, schema: Schema.String })
const slot = "practice"

const pause = Effect.gen(function*() {
  const match = yield* Session.open(WindRelay, {})
  yield* match.send(WindRelay, new Start({ runId: "practice" }))
  yield* match.step()
  yield* match.send(Race, new Boost())
  yield* match.send(WindRelay, new PauseRun())
  yield* match.step()
  return yield* Run.write({ slot, value: yield* match.checkpoint, expectedRevision: 0 })
})

const resume = Effect.gen(function*() {
  const saved = Option.getOrThrow(yield* Run.read(slot))
  const match = yield* Session.restore(WindRelay, saved.value)
  const scenes = yield* match.read(s => s.scenes.map(scene => `${scene.name} (${scene.status})`))
  yield* Console.log("Restored", scenes.join(" + "))
  yield* match.send(WindRelay, new Continue())
  yield* match.step()
  for (let tick = 2; tick <= 76; tick++) {
    if (tick === 31) yield* match.send(Race, new Boost())
    yield* match.step()
  }
  const results = yield* match.read(s => s.current)
  if (results.name === "Results") yield* Console.log("Finished in", results.state.props.ticks, "race ticks")
  return yield* Run.write({ slot, value: yield* match.checkpoint, expectedRevision: saved.revision })
})

// Each match closes before the next begins. The store spans both scopes.
const play = Effect.gen(function*() {
  yield* Console.log("Saved revision", yield* Effect.scoped(pause))
  yield* Console.log("Saved revision", yield* Effect.scoped(resume))
})

await Effect.runPromise(Effect.provide(play, Save.memory))
