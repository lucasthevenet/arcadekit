import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Inspector } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Rink } from "../examples/rink.ts"

it.effect("inspector imports without a DOM and fails to mount without disturbing a running session", () =>
  Effect.gen(function*() {
    const game = Simulation.fromScene(Rink)
    const session = yield* Session.open(game, {})
    const recorder = yield* Replay.record(session)
    const error = yield* Effect.flip(Inspector.mount(session))
    assert.ok(error instanceof Inspector.Unavailable)
    yield* session.step({ steer: 1 })
    assert.equal((yield* Replay.verify(game, yield* recorder.stop)).state.model.x, 162)
  }))
