import { Effect, Ref } from "effect"
import * as Scene from "../src/Scene.ts"
import * as State from "../src/State.ts"
import { Race } from "./race.ts"
import { Screen, WindRelay, WrongScreen } from "./wind-relay-protocol.ts"

// examples/relay/relay.ts. The parent used to select its children from the model.
// Here it calls a race by id, and that race calls back when it finishes.

export const WindRelayLayer = WindRelay.toLayer(Effect.gen(function*() {
  const { id } = yield* Scene.address
  const race = yield* Race.client
  const screen = yield* State.make("screen", { schema: Screen, initial: { _tag: "Lobby" } })
  const racing = Effect.flatMap(Ref.get(screen), current =>
    current._tag === "Racing" ? Effect.succeed(current) : Effect.fail(new WrongScreen({ screen: current._tag })))

  return WindRelay.of({
    Start: Effect.fnUntraced(function*({ payload: { runId } }) {
      const { _tag } = yield* Ref.get(screen)
      if (_tag !== "Lobby") return yield* new WrongScreen({ screen: _tag })
      yield* Effect.orDie(race(runId).Begin({ parent: id }))
      yield* Ref.set(screen, { _tag: "Racing", runId, paused: false })
    }),
    SetPaused: Effect.fnUntraced(function*({ payload: { paused } }) {
      const current = yield* racing
      yield* Effect.orDie(race(current.runId).SetPaused({ paused }))
      yield* Ref.set(screen, { ...current, paused })
    }),
    ShowResults: Effect.fnUntraced(function*({ payload: { ticks } }) {
      const { runId } = yield* racing
      yield* Ref.set(screen, { _tag: "Results", runId, ticks })
    }),
    ReturnHome: () => Ref.set(screen, { _tag: "Lobby" }),
    GetScreen: () => Ref.get(screen)
  })
}))
