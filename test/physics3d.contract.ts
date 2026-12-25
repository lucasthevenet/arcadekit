import type { Effect, Layer } from "effect"
import { Scene } from "arcadekit"
import { Entity, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Quat, Vec2, Vec3 } from "arcadekit/math"
import type { Physics2D } from "arcadekit/physics/2d"
import { Body, Groups, Physics3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier3D } from "@arcadekit/rapier/3d"

declare const ref: Entity.Ref
const physics: Physics3D.Definition = Physics3D.define({ gravity: Vec3.make(0, -9.81, 0) })
const running: Layer.Layer<Physics3D.Engine, Rapier3D.InitializationError> = Rapier3D.layer
void running
// @ts-expect-error the solver can fail to load
const infallible: Layer.Layer<Physics3D.Engine> = Rapier3D.layer
// @ts-expect-error the options belong to the definition
Rapier3D.layer({ lengthUnit: 2 })
const DropLogic = Scene.simulation({ name: "Drop", world: World.define(physics) }).logic({})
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
const piece = Prefab.make("Piece", Body.parts)
const view = World.define(physics).initial(w => {
  const id = w.spawn(piece, Body.at(block, { ...Vec3.zero, rotation, angular: Vec3.unitX }))
  w.set(id, Body.Pose, Body.pose(Vec3.one, rotation))
  w.set(id, Body.Impulse, Body.motion(Vec3.unitX, Vec3.unitZ))
  // @ts-expect-error packed poses need a full orientation
  w.set(id, Body.Pose, Vec3.zero)
  // @ts-expect-error angular motion cannot be scalar
  w.set(id, Body.Velocity, { ...Vec3.zero, angular: 1 })
  // @ts-expect-error portable references must be resolved
  w.despawn(ref)
})
const frame = view.resource(physics.frame)
frame.castShape(Shape.capsule(1, 0.25), { ...Vec3.one, rotation }, Vec3.unitX, 10)
frame.overlap(Shape.sphere(1), Body.pose(Vec3.zero))
// @ts-expect-error no Z component
frame.raycast(Vec3.zero, Vec2.unitX, 3)
// @ts-expect-error no nested compound shapes
Shape.compound([{ shape: Shape.compound([{ shape: Shape.sphere(1) }]) }])
declare const flat: boolean
const hills = Shape.heightfield({ width: 64, depth: 48, columns: 32, rows: 24, height: (x, z) => x * z / 100 })
Body.fixed({ shape: hills, friction: 1 })
Body.fixed({ shape: flat ? Shape.box(9, 1, 9) : hills })
Body.fixed({ shape: Shape.box(9, 1, 9), sensor: flat })
// @ts-expect-error a sensor cannot be a height field
Body.fixed({ shape: hills, sensor: true })
// @ts-expect-error hills do not fall
Body.dynamic({ shape: hills })
// @ts-expect-error hills do not move
Body.kinematic({ shape: hills })
declare const anyBody: Body.Definition
void ({ ...anyBody, joints: [] } satisfies Body.Definition)
// @ts-expect-error a finished body can be a height field, so spread it instead
Body.dynamic(anyBody)
// @ts-expect-error a height field cannot be a part
Shape.compound([{ shape: hills }])
// @ts-expect-error a query takes no height field
frame.overlap(hills, Vec3.zero)
// @ts-expect-error a sweep takes no height field
frame.castShape(hills, Vec3.zero, Vec3.unitX, 1)
// @ts-expect-error the heights come from a function
Shape.heightfield({ width: 64, depth: 64, columns: 1, rows: 1, height: [0, 1, 2, 3] })
// @ts-expect-error only a quaternion defines a rotation
Body.at(block, { ...Vec3.zero, rotation: Vec3.unitY })
// @ts-expect-error a box needs depth
Shape.box(3, 4)
// @ts-expect-error contacts are immutable
frame.contacts[0]!.phase = "stay"
// @ts-expect-error a physics system requires the matching frame resource
World.define({ components: physics.components, systems: physics.systems })

const steer = Query.make({ write: { velocity: Body.Velocity }, read: { pose: Body.Pose } })
System.define("Spin", { query: steer, phase: Phase.motion, read: { last: physics.frame } }).make($ => {
  $.rows.forEach(({ pose, velocity }) => {
    velocity.angularY = Body.rotation(pose).w
    // @ts-expect-error read-only query column
    pose.qx = 1
  })
  $.rows.chunks(({ velocity }) => {
    const z: Float32Array = velocity.angularZ
    z.fill(0)
  })
  // @ts-expect-error the previous frame is read-only
  $.resources.last = frame
})
