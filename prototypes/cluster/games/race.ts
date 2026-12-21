import { Effect, Ref, Schema } from "effect"
import { Rpc } from "effect/rpc"
import * as Scene from "../src/Scene.ts"
import * as State from "../src/State.ts"
import { WindRelay } from "./wind-relay-protocol.ts"

// examples/race/race.ts. Its CoolingDown, Empty and RaceOver events become errors.

export class CoolingDown extends Schema.TaggedError<CoolingDown>()("CoolingDown", { remaining: Schema.Int }) {}
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
export class RaceOver extends Schema.TaggedError<RaceOver>()("RaceOver", {}) {}

export const Race = Scene.make("Race", [
  Rpc.make("Begin", { payload: { parent: Schema.String } }),
  Rpc.make("Boost", {
    success: Schema.Struct({ readyAt: Schema.Int }), error: Schema.Union([CoolingDown, Empty, RaceOver])
  }),
  Rpc.make("SetPaused", { payload: { paused: Schema.Boolean } }),
  Rpc.make("GetDistance", { success: Schema.Int })
])

export const RaceLayer = Race.toLayer(Effect.gen(function*() {
  const relay = yield* WindRelay.client
  const state = yield* State.make("race", {
    schema: Schema.Struct({
      parent: Schema.NullOr(Schema.String), paused: Schema.Boolean, time: Schema.Int,
      distance: Schema.Int, charges: Schema.Int, readyAt: Schema.Int, finished: Schema.Boolean
    }),
    initial: { parent: null, paused: false, time: 0, distance: 0, charges: 2, readyAt: 0, finished: false }
  })

  yield* Scene.onTick(Effect.gen(function*() {
    const race = yield* Ref.get(state)
    // A parent cannot freeze this scene from outside, so it keeps its own clock and pause flag.
    if (race.parent === null || race.paused || race.finished) return
    const time = race.time + 1
    if (race.distance + 1 < 100) return yield* Ref.set(state, { ...race, time, distance: race.distance + 1 })
    yield* Ref.set(state, { ...race, time, distance: 100, finished: true })
    yield* Scene.keepAlive(false)
    yield* Effect.orDie(relay(race.parent).ShowResults({ ticks: time }))
  }))

  return Race.of({
    Begin: ({ payload }) => Effect.andThen(
      Ref.update(state, race => ({ ...race, parent: payload.parent })), Scene.keepAlive(true)
    ),
    Boost: Effect.fnUntraced(function*() {
      const race = yield* Ref.get(state)
      const now = race.time + 1
      if (race.finished) return yield* new RaceOver()
      if (race.charges === 0) return yield* new Empty()
      if (now < race.readyAt) return yield* new CoolingDown({ remaining: race.readyAt - now })
      const readyAt = now + 30
      yield* Ref.set(state, { ...race, charges: race.charges - 1, readyAt, distance: race.distance + 12 })
      return { readyAt }
    }),
    SetPaused: ({ payload: { paused } }) => Ref.update(state, race => ({ ...race, paused })),
    GetDistance: () => Effect.map(Ref.get(state), race => race.distance)
  })
}), { maxIdleTicks: 60 })
