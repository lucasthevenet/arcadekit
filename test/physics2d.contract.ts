import type { Effect, Scope } from "effect"
import { Entity, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

declare const engine: Physics2D.Integration
declare const ref: Entity.Ref
const config = Physics2D.define({ gravity: { x: 0, y: -10 }, events: true })
const acquire: Effect.Effect<Physics2D.Integration, Rapier2D.InitializationError, Scope.Scope> = Rapier2D.make(config)
void acquire
const orb = Body.dynamic({ shape: Shape.circle(0.5), groups: Groups.make(1, 2) })
const prefab = Prefab.make("Orb", Body.parts)
const level = World.define(engine)
const state = level.initial(world => {
  const id = world.spawn(prefab, Body.at(orb, { x: 0, y: 1 }))
  world.set(id, Body.Velocity, { x: 1, y: 0, angular: 0 })
  // @ts-expect-error entity refs from contacts require resolution
  world.despawn(ref)
  // @ts-expect-error packed poses include a rotation
  world.set(id, Body.Pose, { x: 1, y: 2 })
})
const frame = state.resource(engine.frame)
for (const { a, b } of frame.contacts) {
  state.resolve(a)
  frame.manifolds(a, b)
}
// @ts-expect-error contacts from the last solver step are immutable
frame.contacts.pop()
// @ts-expect-error a query direction needs both coordinates
frame.raycast({ x: 0, y: 0 }, { y: 1 }, 2)
// @ts-expect-error only supported shape kinds can reach the solver
Body.fixed({ shape: { kind: "sphere", radius: 1 } })
// @ts-expect-error a physics system needs its frame resource
World.define({ components: engine.components, systems: engine.systems })

const steer = Query.make({ write: { v: Body.Velocity }, read: { pose: Body.Pose } })
System.define("Steer", { query: steer, phase: Phase.motion, read: { last: engine.frame } }).make($ => {
  $.rows.forEach(({ v, pose }) => {
    v.x = pose.y
    // @ts-expect-error read-only pose
    pose.angle++
  })
  $.rows.chunks(({ v }) => {
    const x: Float32Array = v.x
    x.fill(1)
  })
  // @ts-expect-error the last contact frame is read-only
  $.resources.last = frame
})
