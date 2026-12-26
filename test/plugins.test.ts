import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Phase, Resource, System, World } from "arcadekit/ecs"
import { Scalar } from "arcadekit/math"
import { Plugin } from "arcadekit/plugins"
import { Story } from "arcadekit/testing"
import { builds, Kite, Weather } from "./fixtures/plugins/plugins.ts"

// The assembler is not part of the tree of nodes, so these fixtures stay here rather than in the example.
const Wind = Resource.make("Wind", Schema.Finite, () => 0)
const Height = Resource.make("Height", Schema.Finite, () => 140)
const capabilities = ["headless", "replay", "rollback"] as const

const breeze = (strength: number) =>
  Plugin.define({
    id: "weather",
    version: 1,
    config: { strength },
    capabilities,
    resources: [Wind],
    systems: [
      System.define("Breeze", { phase: Phase.intent, write: { wind: Wind } }).make(({ resources, tick }) => {
        resources.wind = strength * Scalar.sin(tick / 46)
      })
    ]
  })
const KitePlugin = Plugin.define({
  id: "kite",
  version: 2,
  requires: { weather: 1 },
  owns: ["altitude"],
  capabilities,
  resources: [Height],
  systems: [
    System.define("Sail", { phase: Phase.motion, read: { wind: Wind }, write: { height: Height } })
      .make(({ resources }) => {
        resources.height += (155 - resources.height) * .045 - resources.wind
      })
  ]
})
const festival = (strength: number) => Plugin.assemble([KitePlugin, breeze(strength)], { require: ["replay"] })

it.effect("dependency order, schedules, configuration and checkpoints are stable", () => Effect.gen(function*() {
  const plan = festival(2)
  const other = Plugin.assemble([breeze(2), KitePlugin])
  assert.equal(plan.build, other.build)
  assert.deepEqual(plan.manifest.map(p => p.id), ["weather", "kite"])
  assert.deepEqual(plan.world.plan.map(s => s.name), ["Breeze", "Sail"])
  const play = ({ world }: typeof plan) =>
    Story.simulate(Node.simulation(Node.Service<{ readonly Festival: true }>()("Festival", {
      make: () => World.add("World", world)
    })))
  const story = yield* play(plan), same = yield* play(other), stronger = yield* play(festival(3))
  story.tick(10)
  same.restore(story.checkpoint())
  story.tick(10)
  same.tick(10)
  assert.equal(same.checkpoint(), story.checkpoint())
  // The world carries the fingerprint of its build, so a save does not load under another configuration.
  assert.throws(() => stronger.restore(story.checkpoint()), Session.InvalidCheckpoint)
  const config = { a: [2, 3] }
  const p = Plugin.define({ id: "a", version: 1, config })
  config.a.push(4)
  assert.deepEqual(p.config.a, [2, 3])
}))

it("fail fast on invalid graphs, owners, capability claims and host requirements", () => {
  const a = { id: "a", version: 1 }
  const b = { id: "b", version: 1 }
  assert.throws(() => Plugin.assemble([a, a]), /Duplicate/)
  assert.throws(() => Plugin.assemble([KitePlugin]), /requires weather/)
  assert.throws(() => Plugin.assemble([KitePlugin, { ...breeze(1), version: 3 }]), /requires weather/)
  assert.throws(() => Plugin.assemble([{ ...a, requires: { b: 1 } }, { ...b, requires: { a: 1 } }]), /cycle/)
  assert.throws(() => Plugin.assemble([KitePlugin, { ...a, owns: ["altitude"] }]), /Conflicting owners/)
  assert.throws(() => Plugin.assemble([{ ...a, needs: ["audio"] }]), /host feature/)
  assert.throws(() => Plugin.assemble([a], { require: ["rollback"] }), /lacks/)
  assert.throws(() => Plugin.define({ ...a, capabilities: ["rollback"] }), /replay/)
})

it.effect("Layer requirements flow through the graph and partial startup releases providers", () =>
  Effect.gen(function*() {
    class Weather extends Context.Service<Weather, number>()("Weather") {}
    class Sail extends Context.Service<Sail, number>()("Sail") {}
    const trace: string[] = []
    const first = Plugin.define({
      id: "weather",
      version: 1,
      layer: Layer.effect(
        Weather,
        Effect.acquireRelease(
          Effect.sync(() => {
            trace.push("open")
            return 7
          }),
          () => Effect.sync(() => trace.push("release"))
        )
      )
    })
    const second = (fail: boolean) =>
      Plugin.define({
        id: "sail",
        version: 1,
        requires: { weather: 1 },
        layer: Layer.effect(
          Sail,
          Effect.gen(function*() {
            const wind = yield* Weather
            if (fail) return yield* Effect.fail("offline")
            return wind * 2
          })
        )
      })
    const use = (fail: boolean) => Sail.pipe(Effect.provide(Plugin.assemble([second(fail), first]).layer))
    assert.equal(yield* use(false), 14)
    assert.equal(yield* Effect.flip(use(true)), "offline")
    assert.deepEqual(trace, ["open", "release", "open", "release"])
  }))

it.effect("a node that asks for nothing above it runs on its own", () => Effect.gen(function*() {
  const sky = yield* Story.simulate(Node.simulation(Weather), { props: { strength: 2 } })
  for (let i = 0; i < 23; i++) sky.tick()
  assert.notEqual(sky.read(weather => weather.wind), 0)
}))

it.effect("a save of a build with the kite round trips, and a build without it refuses the save", () =>
  Effect.gen(function*() {
  const game = yield* Session.run(Session.local(builds.full, { props: { strength: 2 } }), {})
  for (let i = 0; i < 60; i++) yield* game.tick()
  const flying = ({ wind }: { readonly wind: Effect.Effect<number> }) => Effect.all({
    wind, kites: Effect.flatMap(Node.all(Kite), kites => Effect.all(kites.map(kite => kite.height)))
  })
  const now = game.read(flying)
  assert.equal(now.kites.length, 1)
  assert.notEqual(now.kites[0], 140)
  const saved = game.checkpoint()

  const again = yield* Session.run(Session.local(builds.full, { props: { strength: 2 }, resume: saved }), {})
  assert.deepEqual(again.read(flying), now)
  for (let i = 0; i < 10; i++) {
    yield* again.tick()
    yield* game.tick()
  }
  assert.deepEqual(again.read(flying), game.read(flying))

  // The kite is a node this build never adds, so the save has a node with nowhere to go.
  const refused = yield* Effect.flip(
    Session.run(Session.local(builds.bare, { props: { strength: 2 }, resume: saved }), {}))
  assert.equal(refused._tag, "InvalidCheckpoint")
  assert.match(refused.message, /Festival has no Kite/)
  }))
