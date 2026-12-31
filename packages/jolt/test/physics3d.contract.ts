import { Effect, type Layer } from "effect"
import { Node } from "arcadekit"
import { Entity, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Quat, Vec2, Vec3 } from "arcadekit/math"
import { Land } from "arcadekit/land"
import type { Physics2D } from "arcadekit/physics/2d"
import { Body, Body3D, Groups, Physics3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

declare const ref: Entity.Ref
const physics: Physics3D.Definition = Physics3D.define({ gravity: Vec3.make(0, -9.81, 0) })
const running: Layer.Layer<Physics3D.Engine, Jolt3D.InitializationError> = Jolt3D.layer
void running
// @ts-expect-error the solver can fail to load
const infallible: Layer.Layer<Physics3D.Engine> = Jolt3D.layer
// @ts-expect-error the options belong to the definition
Jolt3D.layer({ lengthUnit: 2 })
class Drop extends Node.Service<Drop>()("Drop", {
  make: () => Effect.map(World.add("World", World.define(physics)), held => held.view)
}) {}
const DropGame = Node.simulation(Drop)
void (Story.simulate(DropGame) satisfies Effect.Effect<unknown, never, Physics3D.Engine>)
// @ts-expect-error a story steps the physics
void (Story.simulate(DropGame) satisfies Effect.Effect<unknown>)
// @ts-expect-error a 2D solver does not run a 3D world
void (Story.simulate(DropGame) satisfies Effect.Effect<unknown, never, Physics2D.Engine>)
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

const ground = Shape.mesh({ vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1], triangles: new Uint16Array([0, 1, 2]) })
declare const rock: Shape.Hull
declare const some: Shape.Shape
Body.fixed({ shape: ground, friction: 1 })
Body.kinematic({ shape: some })
Body.fixed({ shape: rock, sensor: true })
// @ts-expect-error a mesh has no mass
Body.dynamic({ shape: ground })
// @ts-expect-error a mesh notices nothing
Body.fixed({ shape: ground, sensor: true })
// @ts-expect-error a mesh has no inside to be in
Body3D.area({ shape: ground })
// @ts-expect-error a mesh is no part of a compound
Shape.compound([{ shape: ground }])
// @ts-expect-error a question is about a solid
frame.overlap(ground, Body.pose(Vec3.zero))
export const swap = Effect.gen(function*() {
  const body = yield* Body3D.make(Body.dynamic({ shape: rock }), Vec3.zero)
  yield* body.definition.update(now => ({ ...now, groups: 1 }))
  yield* body.definition.update(now => ({ ...now, shape: rock }))
  yield* body.definition.set(Body.fixed({ shape: ground }))
  // @ts-expect-error the body may be dynamic
  yield* body.definition.update(now => ({ ...now, shape: ground }))
})

// What a game with solids only writes goes on to compile.
const crate = Body.dynamic({ shape: Shape.box(1, 1, 1) }), hero = Body.kinematic({ shape: Shape.capsule(1, 0.4) })
export const made = (options: Body.Options, more: Partial<Body.Options>) => [
  Body.dynamic(options), Body.fixed(options), Body.kinematic({ ...options, ...more }), Body.dynamic({ ...crate, density: 5 }), Body.dynamic({ shape: hero.shape })
]
export interface Named extends Body.Options { readonly name: string }
frame.overlap(hero.shape, Body.pose(Vec3.zero))
Body3D.area({ shape: crate.shape })
Body.kinematic({ shape: rock, sensor: ref.index > 0 })

// Land in a match
const field = Land.make({ width: 32, depth: 32, height: () => 0 })
class Meadow extends Node.Service<Meadow>()("Meadow", {
  make: () => Effect.map(Land.add("Land", field, { friction: 1 }), land => ({ land }))
}) {}
// Bodies can stand on it, so whoever runs it needs a solver.
void (Story.simulate(Node.simulation(Meadow)) satisfies Effect.Effect<unknown, never, Physics3D.Engine>)
// @ts-expect-error a match with land needs a solver
void (Story.simulate(Node.simulation(Meadow)) satisfies Effect.Effect<unknown>)
// @ts-expect-error land has no density
Land.add("Land", field, { density: 1 })
// A `make` runs again for whoever joins, so it gets no ground that a crater can change. Whoever adds the node asks for it.
export const rooted = Effect.gen(function*() {
  const land = yield* Land.add("Land", field)
  // @ts-expect-error what a match shows is for a renderer, and only `Land.at` says what is there
  Land.placeAt(yield* land.shown, 0, 0)
})
// @ts-expect-error a land is made first
Land.add("Land", { width: 32, depth: 32, height: () => 0 })
class Asker extends Node.Service<Asker>()("Asker", {
  make: () => Node.process(Effect.asVoid(Effect.map(Land.at(0, 0), place => place._tag === "Ground" ? place.height : 0)))
}) {}
void (Story.simulate(Node.simulation(Asker)) satisfies Effect.Effect<unknown>)
// @ts-expect-error only a match has land to ask for
void (Effect.runSync(Land.at(0, 0)))
class Digger extends Node.Service<Digger>()("Digger", {
  make: () => Node.process(Land.change({ x: 0, z: 0, radius: 3 }, (now, { distance }) => now === undefined ? now : now + distance - 3))
}) {}
void (Story.simulate(Node.simulation(Digger)) satisfies Effect.Effect<unknown>)
// @ts-expect-error only a match has land to change
void (Effect.runSync(Land.change({ x: 0, z: 0, radius: 3 }, now => now)))
