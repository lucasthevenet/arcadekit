import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect } from "effect"
import { Game } from "arcadekit"
import { Inspector } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Rink } from "../examples/rink.ts"

test("inspector imports without a DOM and fails to mount without disturbing a running session", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const game = Game.fromScene(Rink)
    const session = yield* Game.open(game, {})
    const recorder = yield* Replay.record(session)
    const error = yield* Effect.flip(Inspector.mount(session))
    assert.ok(error instanceof Inspector.Unavailable)
    yield* session.step({ steer: 1 })
    assert.equal((yield* Replay.verify(game, yield* recorder.stop)).state.model.x, 162)
  }))))
