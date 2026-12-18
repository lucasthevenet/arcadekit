import { Console, Deferred, Effect } from "effect"
import { Session } from "arcadekit"
import { Boost } from "./race.ts"
import { Ranked, Scores } from "./ranked.ts"

const play = Effect.gen(function*() {
  const submitted = yield* Deferred.make<void>()
  const match = yield* Session.open(Ranked, { runId: "practice" }).pipe(
    Effect.provideService(Scores, {
      submit: result => Effect.gen(function*() {
        yield* Console.log("Score", result)
        yield* Deferred.succeed(submitted, undefined)
      })
    })
  )

  for (let tick = 1; tick <= 100; tick++) {
    const ticket = tick === 1 || tick === 2 || tick === 31
      ? yield* match.send(new Boost())
      : undefined
    const { state } = yield* match.step()
    if (ticket) {
      const receipt = yield* ticket.awaitConfirmed
      const result = receipt._tag === "Rejected" ? receipt.reason._tag : "Boosted"
      yield* Console.log(`Tick ${tick} · ${result} · ${state.model.distance} m`)
    }
    if (state.model.finished) break
  }
  // The last tick confirms the finish. The separate score policy may still be running.
  yield* Effect.raceFirst(Deferred.await(submitted), match.awaitExit)
})

await Effect.runPromise(Effect.scoped(play))
