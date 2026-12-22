/**
 * The old `Multiplayer` host and client over the old-runtime Domino fixture. Phase 6 deletes this file with
 * `Multiplayer`, `Scene.define` and `test/legacy-dominoes.ts`.
 *
 * The rule it protects — a late push rewinds every peer to the same solver bytes, poses and contact history — is kept
 * on the kernel by `test/physics3d.test.ts: a late push rewinds the 3D host and client to the same solver, poses and
 * contact history`, over `examples/dominoes/dominoes.ts` and `Session.online`.
 */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { dominoes, Push, settings } from "./legacy-dominoes.ts"

it.effect("a late push rewinds the 3D host and client to the same solver, poses and contact history", () =>
  Effect.scoped(Effect.gen(function*() {
    const { scene } = yield* dominoes
    const rules = Multiplayer.bind(Multiplayer.define(scene, {
      maxPlayers: 2, hashInterval: 1
    }), ["red", "blue"])
    const host = yield* Multiplayer.host(rules, {}, { match: "domino", seed: 41, maxPrediction: 40 })
    const snapshot = yield* host.snapshot("red")
    const red = yield* Multiplayer.client(rules, "red", snapshot, { maxPrediction: 40 })
    const blue = yield* Multiplayer.client(rules, "blue", yield* host.snapshot("blue"), { maxPrediction: 40 })
    yield* red.player.send(new Push())
    const { packet } = yield* red.step()
    let reference = scene.initial({}, { seed: 41, players: rules.players.length })
    for (let i = 0; i < 36; i++) {
      reference = scene.step(reference, { messages: i === 0 ? [scene.local(new Push())] : [] }).state
      yield* host.step()
      yield* blue.step()
    }
    assert.ok(reference.model.impacts > 0)
    assert.equal(yield* host.read(s => s.predicted.model.impacts), 0)
    assert.deepEqual((yield* host.receive("red", packet)).rollback, { from: 1, through: 36 })
    for (let i = 0; i < 36; i++) yield* blue.receive(yield* host.confirm())
    const expected = scene.checkpoint(reference)
    assert.ok((yield* host.checkpoint) === expected)
    assert.ok((yield* blue.checkpoint) === expected)
  })).pipe(Effect.provide(Rapier3D.layer(settings))))
