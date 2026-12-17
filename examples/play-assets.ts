import { Effect } from "effect"
import { Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Art, Circuit, Sprint } from "./assets.ts"

const play = Effect.gen(function*() {
  yield* Asset.prefetch([Art.course])
  const match = yield* Session.open(Circuit, {})
  const start = yield* match.read(s => s.current.state)
  console.log("Starting", start.prepared.course.name, "at", start.model.x)
  console.log("Assets in use", (yield* Asset.stats).leases)

  const save = Sprint.checkpoint(start)
  yield* match.stop
  yield* Asset.clear

  let state = yield* Sprint.restore(save)
  while (state.model.x < state.prepared.course.finish) state = Sprint.step(state).state
  console.log("Finished on tick", state.tick, "with", (yield* Asset.stats).resident, "cached assets")
})

await Effect.runPromise(Effect.scoped(play).pipe(Effect.provide(Asset.layer())))
