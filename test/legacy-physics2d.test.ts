/**
 * Old-runtime physics cases whose rule has no kernel expression. Phase 6 deletes this file with `Scene.define`.
 *
 * `Scene.Status` ("paused" and "sleeping" subtrees) is COVERAGE.md finding 1: the kernel can stop a whole session
 * (`frozen`) or drop a child, but not hold one subtree still while its siblings tick and then resume it where it
 * stopped. The solver half of this rule — a Rapier world resuming mid-contact on a fresh engine with the same future
 * bytes — is kept on the kernel by `test/physics2d.test.ts: a sensor admits the ball, a solid stops it and
 * mid-contact restore preserves each tick` and `test/scene-physics.test.ts: a world restored from a format 5
 * checkpoint keeps simulating the same bytes`.
 */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { settings } from "./legacy-landing.ts"
import { pausedLanding } from "./paused-landing.ts"
import { Continue, PauseRun } from "./legacy-relay.ts"

it.effect("a sleeping Rapier world resumes mid-contact on a new engine with the same future solver bytes", () => Effect.gen(function*() {
  const play = (saved?: string) => Effect.scoped(Effect.gen(function*() {
    const game = yield* pausedLanding
    const match = saved ? yield* Session.restore(game, saved) : yield* Session.open(game, {})
    if (!saved) {
      for (let i = 0; i < 41; i++) yield* match.step()
      yield* match.send(game, new PauseRun())
      yield* match.step()
    }
    const paused = yield* match.checkpoint
    yield* match.send(game, new Continue())
    yield* match.step()
    for (let i = 42; i < 65; i++) yield* match.step()
    assert.deepEqual(yield* match.read(s => s.current.state.model), { crossed: true, landed: true })
    return { paused, final: yield* match.checkpoint }
  })).pipe(Effect.provide(Rapier2D.layer(settings)))
  const live = yield* play()
  assert.deepEqual(yield* play(live.paused), live)
}))
