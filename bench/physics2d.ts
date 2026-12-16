// Fixed-step physics, ECS synchronization, ordered contacts and snapshot publication.
// Explicit JSON save/restore and the replay cross-check stay outside the timing loop.
import { Effect, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const push = System.define("Push", {
  phase: Phase.intent, query: Query.make({ write: { impulse: Body.Impulse } })
}).make(({ rows, tick }) => {
  if (tick % 15 !== 0) return
  const target = 1 + (tick / 15) % 16
  rows.forEach(({ entity, impulse }) => {
    if (entity.index === target) {
      impulse.x = 0.01
      impulse.y = 0.35
    }
  })
})

export const benchmark = Effect.scoped(Effect.gen(function*() {
  const physics = yield* Rapier2D.make()
  const world = World.define({ ...physics, systems: [push, ...physics.systems] })
  const scene = Scene.define({
    name: "Stack", clock: Tick.fixed(60), model: Schema.Struct({}), world
  }).logic({
    init({ world }) {
      const floor = Body.fixed({ shape: Shape.box(200, 1) })
      const ball = Body.dynamic({ shape: Shape.circle(0.4), restitution: 0.15, canSleep: false })
      world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.5 }))
      for (let i = 0; i < 128; i++) {
        world.spawn(Body.prefab, Body.at(ball, { x: (i % 16) - 8, y: 0.75 + Math.floor(i / 16) * 0.9 }))
      }
      return {}
    }
  })
  let state = scene.initial({})
  for (let i = 0; i < 90; i++) state = scene.step(state).state
  const save = scene.checkpoint(state)
  const times: number[] = []
  let contacts = 0
  for (let i = 0; i < 300; i++) {
    const start = performance.now()
    state = scene.step(state).state
    times.push(performance.now() - start)
    contacts += state.world.resource(physics.frame).contacts.length
  }
  if (!contacts || state.world.size !== 129) throw new Error("Expected 128 balls and contacts")
  const checkpoint = scene.checkpoint(state)
  let restored = yield* scene.restore(save)
  while (restored.tick < state.tick) restored = scene.step(restored).state
  if (scene.checkpoint(restored) !== checkpoint) throw new Error("Physics replay diverged")
  times.sort((a, b) => a - b)
  const percentile = (p: number) => +times[Math.ceil(times.length * p) - 1]!.toFixed(3)
  return {
    checkpoint, contacts, replayTicks: state.tick - 90,
    p50ms: percentile(0.50), p95ms: percentile(0.95), p99ms: percentile(0.99)
  }
}))
