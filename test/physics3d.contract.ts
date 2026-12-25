import type { Effect, Layer } from "effect"
import { Entity, Scene, System, World } from "arcadekit"
import { Quat, Vec2, Vec3 } from "arcadekit/math"
import type { Physics2D } from "arcadekit/physics/2d"
import { Body, Groups, Physics3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier3D } from "@arcadekit/rapier/3d"

declare const ref: Entity.Id
const physics: Physics3D.Definition = Physics3D.define({ gravity: Vec3.make(0, -9.81, 0) })
const running: Layer.Layer<Physics3D.Engine, Rapier3D.InitializationError> = Rapier3D.layer
void running
// @ts-expect-error the solver can fail to load
const infallible: Layer.Layer<Physics3D.Engine> = Rapier3D.layer
// @ts-expect-error the options belong to the definition
Rapier3D.layer({ lengthUnit: 2 })
const DropLogic = Scene.simulation({ name: "Drop", systems: [physics] }).logic({})
void (Story.simulate(DropLogic) satisfies Effect.Effect<unknown, never, Physics3D.Engine>)
// @ts-expect-error a story steps the physics
void (Story.simulate(DropLogic) satisfies Effect.Effect<unknown>)
// @ts-expect-error a 2D solver does not run a 3D world
void (Story.simulate(DropLogic) satisfies Effect.Effect<unknown, never, Physics2D.Engine>)
const rotation = Quat.fromAxisAngle(Vec3.unitZ, 0.6)
const block = Body.dynamic({
  shape: Shape.compound([
    { shape: Shape.cylinder(1, 0.5) },
    { shape: Shape.cone(0.5, 0.2), position: Vec3.unitY, rotation }
  ]),
  groups: Groups.make(1, 3)
})
const Piece = Entity.make("Piece", { has: Body.parts() })
const view = World.make({ entities: [Piece], systems: [physics] }).initial(w => {
  const id = w.spawn(Piece, { body: block, pose: Body.pose(Vec3.zero, rotation), velocity: Body.motion(Vec3.zero, Vec3.unitX) })
  w.set(id, Body.Pose, Body.pose(Vec3.one, rotation))
  w.set(id, Body.Impulse, Body.motion(Vec3.unitX, Vec3.unitZ))
  // Fields that are left out stay as they are.
  w.set(id, Body.Pose, Vec3.zero)
  // @ts-expect-error angular motion cannot be scalar
  w.set(id, Body.Velocity, { ...Vec3.zero, angular: 1 })
  w.despawn(ref)
})
const frame = view.resource(physics.frame)
frame.castShape(Shape.capsule(1, 0.25), { ...Vec3.one, rotation }, Vec3.unitX, 10)
frame.overlap(Shape.sphere(1), Body.pose(Vec3.zero))
// @ts-expect-error no Z component
frame.raycast(Vec3.zero, Vec2.unitX, 3)
// @ts-expect-error no nested compound shapes
Shape.compound([{ shape: Shape.compound([{ shape: Shape.sphere(1) }]) }])
// @ts-expect-error only a quaternion defines a rotation
Body.pose(Vec3.zero, Vec3.unitY)
// @ts-expect-error a box needs depth
Shape.box(3, 4)
// @ts-expect-error contacts are immutable
frame.contacts[0]!.phase = "stay"

System.make("Spin", {
  queries: { bodies: { write: { velocity: Body.Velocity }, read: { pose: Body.Pose } } },
  phase: "motion", read: { last: physics.frame },
  step: $ => {
    $.queries.bodies.forEach(({ pose, velocity }) => {
      velocity.angularY = Body.rotation(pose).w
      // @ts-expect-error read-only query column
      pose.qx = 1
    })
    $.queries.bodies.chunks(({ velocity }) => {
      const z: Float32Array = velocity.angularZ
      z.fill(0)
    })
    // @ts-expect-error the previous frame is read-only
    $.last = frame
  }
})
