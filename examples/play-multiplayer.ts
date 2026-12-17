import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Race } from "./multiplayer.ts"

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const host = yield* Multiplayer.host(Race, {}, { match: "practice", seed: 17 })
  const snapshot = yield* host.snapshot("coral")
  const coral = yield* Multiplayer.client(Race, "coral", snapshot)
  const mint = yield* Multiplayer.client(Race, "mint", yield* host.snapshot("mint"))

  // Delay Mint's first input by three ticks. Both players can keep moving.
  let delayed = ""
  for (let tick = 1; tick <= 4; tick++) {
    if (tick === 1) yield* mint.player.send(new Dash())
    const a = yield* coral.step({ move: 1 })
    const b = yield* mint.step({ move: 1 })
    yield* host.receive("coral", a.packet)
    if (tick === 1) delayed = b.packet
    else yield* host.receive("mint", b.packet)
    yield* host.step()
  }

  console.log("Coral predicted", yield* coral.read(s => s.predicted.model))
  const correction = yield* host.receive("mint", delayed)
  console.log("Host replayed ticks", correction.rollback)
  for (let i = 0; i < 4; i++) {
    const frame = yield* host.confirm()
    yield* coral.receive(frame)
    yield* mint.receive(frame)
  }
  const final = yield* host.checkpoint
  if (final !== (yield* coral.checkpoint) || final !== (yield* mint.checkpoint)) {
    throw new Error("The players diverged")
  }
  console.log("Both clients confirmed", yield* coral.read(s => s.confirmed.model))
})))
