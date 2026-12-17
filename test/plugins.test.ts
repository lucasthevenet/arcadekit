import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Context, Effect, Layer } from "effect"
import { Simulation, Session } from "arcadekit"
import { Plugin } from "arcadekit/plugins"
import { Replay } from "arcadekit/replay"
import { breeze, festival, Height, Kite } from "../examples/plugins.ts"

it("dependency order, schedules, configuration and checkpoint contracts are stable", () => {
  const { plan, scene } = festival(2)
  const other = Plugin.assemble([breeze(2), Kite])
  assert.equal(plan.build, other.build)
  assert.deepEqual(plan.manifest.map(p => p.id), ["weather", "kite"])
  assert.deepEqual(plan.world.plan.map(s => s.name), ["Breeze", "Sail"])
  const state = scene.step(scene.initial({})).state
  const key = Plugin.contract(plan, state.world)
  const restored = other.restore(plan.capture(state.world))
  assert.equal(key, other.digest(restored))
  assert.equal(restored.resource(Height), state.world.resource(Height))
  assert.throws(() => festival(3).plan.restore(plan.capture(state.world)), /Incompatible/)
  const config = { a: [2, 3] }
  const p = Plugin.define({ id: "a", version: 1, config })
  config.a.push(4)
  assert.deepEqual(p.config.a, [2, 3])
})
it("fail fast on invalid graphs, owners, capability claims and host requirements", () => {
  const a = { id: "a", version: 1 }
  const b = { id: "b", version: 1 }
  assert.throws(() => Plugin.assemble([a, a]), /Duplicate/)
  assert.throws(() => Plugin.assemble([Kite]), /requires weather/)
  assert.throws(() => Plugin.assemble([Kite, { ...breeze(1), version: 3 }]), /requires weather/)
  assert.throws(() => Plugin.assemble([{ ...a, requires: { b: 1 } }, { ...b, requires: { a: 1 } }]), /cycle/)
  assert.throws(() => Plugin.assemble([Kite, { ...a, owns: ["altitude"] }]), /Conflicting owners/)
  assert.throws(() => Plugin.assemble([{ ...a, needs: ["audio"] }]), /host feature/)
  assert.throws(() => Plugin.assemble([a], { require: ["rollback"] }), /lacks/)
  assert.throws(() => Plugin.define({ ...a, capabilities: ["rollback"] }), /replay/)
})
it.effect("Layer requirements flow through the graph and partial startup releases providers", () => Effect.gen(function*() {
  class Weather extends Context.Service<Weather, number>()("Weather") {}
  class Sail extends Context.Service<Sail, number>()("Sail") {}
  const trace: string[] = []
  const first = Plugin.define({
    id: "weather", version: 1, layer: Layer.effect(Weather, Effect.acquireRelease(
      Effect.sync(() => { trace.push("open"); return 7 }), () => Effect.sync(() => trace.push("release"))))
  })
  const second = (fail: boolean) => Plugin.define({
    id: "sail", version: 1, requires: { weather: 1 }, layer: Layer.effect(Sail, Effect.gen(function*() {
      const wind = yield* Weather
      if (fail) return yield* Effect.fail("offline")
      return wind * 2
    }))
  })
  const use = (fail: boolean) => Sail.pipe(Effect.provide(Plugin.assemble([second(fail), first]).layer))
  assert.equal(yield* use(false), 14)
  assert.equal(yield* Effect.flip(use(true)), "offline")
  assert.deepEqual(trace, ["open", "release", "open", "release"])
}))
it.effect("replay verifies identical plugins and rejects changed simulation configuration", () => Effect.gen(function*() {
  const { scene, plan } = festival(2)
  const game = Simulation.fromScene(scene)
  yield* Effect.scoped(Effect.gen(function*() {
    const session = yield* Session.open(game, {})
    const recorder = yield* Replay.record(session, { build: plan.build })
    for (let i = 0; i < 40; i++) yield* session.step()
    const tape = yield* recorder.stop
    const result = yield* Replay.verify(game, tape, { build: plan.build })
    assert.equal(result.tick, 40)
    const changed = festival(3)
    const mismatch = yield* Effect.flip(Replay.verify(Simulation.fromScene(changed.scene), tape, { build: changed.plan.build }))
    assert.equal(mismatch._tag, "InvalidReplay")
    yield* Effect.flip(changed.scene.restore(result.checkpoint))
  }))
}))
