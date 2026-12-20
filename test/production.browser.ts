import { Effect } from "effect"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Snapshot } from "arcadekit/replay"
import { count, dominoes, Push, settings } from "../examples/dominoes/dominoes.ts"

export * as saves from "./save.browser.ts"
export { record } from "./replay.browser.ts"

// The same simulation runs unbundled on Node and in the optimized browser build.
export const tabletop = () => Effect.runPromise(Effect.gen(function*() {
  const { scene } = yield* dominoes
  let state = scene.initial({}, { seed: 25 })
  const hashes = []
  for (let i = 1; i <= 300; i++) {
    state = scene.step(state, i === 1 ? { messages: [scene.local(new Push())] } : {}).state
    if (i % 60 === 0) hashes.push(Snapshot.hash(scene.checkpoint(state)))
    if (i === 120) state = yield* scene.restore(scene.checkpoint(state))
  }
  if (state.model.fallen !== count) throw new Error(`Only ${state.model.fallen} of ${count} dominoes fell`)
  return { fallen: state.model.fallen, hashes }
}).pipe(Effect.provide(Rapier3D.layer(settings))))
