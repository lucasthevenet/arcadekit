import { Effect } from "effect"
import { Session } from "arcadekit"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Snapshot } from "arcadekit/replay"
import { count, DominoRunGame, Tabletop } from "../packages/rapier/test/fixtures/dominoes/dominoes.ts"

export * as saves from "../packages/arcadekit/test/save.browser.ts"
export { record } from "../packages/arcadekit/test/replay.browser.ts"
export { crowd } from "../packages/arcadekit/test/avoidance.browser.ts"
export { found as noise } from "../packages/arcadekit/test/noise.browser.ts"

// The same simulation runs unbundled on Node and in the optimized browser build.
export const tabletop = () => Effect.runPromise(Effect.gen(function*() {
  let session = yield* Session.run(DominoRunGame, { seed: 25 })
  session.press("0", Tabletop.Push)
  const hashes = []
  for (let i = 1; i <= 300; i++) {
    yield* session.tick()
    if (i % 60 === 0) hashes.push(Snapshot.hash(session.checkpoint()))
    // Carry on from a saved copy halfway, which must not change anything after it.
    if (i === 120) session = yield* Session.run(DominoRunGame, { resume: session.checkpoint() })
  }
  const { fallen } = session.confirmed.game.read(game => game.run)
  if (fallen !== count) throw new Error(`Only ${fallen} of ${count} dominoes fell`)
  return { fallen, hashes }
}).pipe(Effect.provide(Rapier3D.layer)))
