import { Effect } from "effect"
import { Session } from "arcadekit"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Snapshot } from "arcadekit/replay"
import { count, dominoes, Push, settings } from "../examples/dominoes/dominoes.ts"

export * as saves from "./save.browser.ts"
export { record } from "./replay.browser.ts"

// The same simulation runs unbundled on Node and in the optimized browser build.
export const tabletop = () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const { DominoRun, DominoRunLogic } = yield* dominoes
  let session = Session.run(Session.local(DominoRunLogic, { seed: 25 }))
  session.send("0", DominoRun, new Push())
  const hashes = []
  for (let i = 1; i <= 300; i++) {
    yield* session.tick()
    if (i % 60 === 0) hashes.push(Snapshot.hash(session.checkpoint()))
    // Carry on from a saved copy halfway, which must not change anything after it.
    if (i === 120) session = Session.run(Session.local(DominoRunLogic, { resume: session.checkpoint() }))
  }
  const { fallen } = session.confirmed.nodes[0]!.model as { readonly fallen: number }
  if (fallen !== count) throw new Error(`Only ${fallen} of ${count} dominoes fell`)
  return { fallen, hashes }
})).pipe(Effect.provide(Rapier3D.layer(settings))))
