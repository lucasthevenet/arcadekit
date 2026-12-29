---
title: "3D physics and collisions"
topics: [physics/3d, rapier/3d, physics]
---

Define bodies and shapes with `arcadekit/physics/3d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

Add the 3D solver to your project.

```sh
pnpm add @dimforge/rapier3d-compat@0.21.0
```

`Body3D.make` turns the node that is being made into a body. Use `Story.simulate` to run the game without a renderer. Drop a crate onto a floor and cast a ray to check what it hits.

```ts
import { Effect, Option } from "effect"
import { Node } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier3D } from "@arcadekit/rapier/3d"

class Floor extends Node.Service<Floor>()("Floor", {
  make: Effect.gen(function*() {
    yield* Body3D.make(Body.fixed({ shape: Shape.box(10, 0.5, 10) }), { x: 0, y: -0.25, z: 0 })
  })
}) {}

const wood = Body.dynamic({ shape: Shape.box(1, 1, 1), friction: 0.7, ccd: true })

class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.gen(function*() {
    const body = yield* Body3D.make(wood, {
      x: 0, y: 3, z: 0,
      rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 4),
      angular: Vec3.make(0, 0, 1)
    })
    return { pose: body.pose.get, me: yield* Node.self }
  })
}) {}

class Tumble extends Node.Service<Tumble>()("Tumble", {
  make: Effect.gen(function*() {
    yield* Body3D.setup({ substeps: 2 })
    yield* Floor.add("Floor")
    return yield* Crate.add("Crate")
  })
}) {}

const run = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Tumble))
  story.tick(90)
  const crate = story.read(crate => crate.me)
  const hit = story.read(() => Body3D.raycast({ x: 0, y: 8, z: 0 }, { x: 0, y: -1, z: 0 }, 12))
  if (Option.isSome(hit)) console.log(hit.value.node.node === crate.node) // true
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier3D.layer)))
```

A body names no solver, so you can declare the nodes and the views at the top of a module. Provide `Rapier3D.layer` once, where the program runs. If you forget it, the program does not compile. Keep it provided for the entire session, including restores and queries on earlier ticks.

A body in 3D has the same members as one [in 2D](/guides/physics2d/#move-a-body), and areas, contacts, groups and snapshots follow the same rules. The default gravity is `{ x: 0, y: -9.81, z: 0 }`. A restore requires the same dimension, solver version and settings.

Set `lengthUnit` in `Body3D.setup` to the typical size of a dynamic body in metres (default `1`). Rapier uses it to scale contact prediction and solver tolerances. For 5 cm tiles, set `lengthUnit: 0.05` to keep the prediction distance smaller than the gap between neighbours. Gravity and the simulation clock stay the same.

## Poses and motion

The `pose` of a body is `{ x, y, z, rotation }`, where `rotation` is a unit quaternion. Its `velocity` and what you give to `push` have `x`, `y`, `z` in metres per second and `angularX`, `angularY`, `angularZ` in radians per second. `push` takes any of the six, for example `body.push({ y: 2, angularY: 0.5 })`. Only dynamic bodies accept impulses. The solver consumes them once, including when a tick has multiple substeps. `Body3D.make` accepts initial linear velocity as `vx`, `vy`, `vz` and angular velocity as a vector.

A node that [follows](/guides/nodes/#draw-it) another one is drawn at the pose of its body. For an object that you place yourself, pass `position: Vec3.toTuple(pose)` and `quaternion: Quat.toTuple(pose.rotation)`. The solver owns the pose of a body in the game. The node above it and visual scale do not change a collider.

## Shapes and contacts

Each body has one collider. Use `Shape.sphere(radius)`, `Shape.box(width, height, depth)`, `Shape.capsule(length, radius)`, `Shape.cylinder(height, radius)` or `Shape.cone(height, radius)`. All dimensions are full lengths in metres. The last three use local Y as their axis. Capsule length measures the straight section.

```ts
const dumbbell = Shape.compound([
  { shape: Shape.cylinder(2, 0.12) },
  { shape: Shape.sphere(0.4), position: Vec3.unitY },
  { shape: Shape.sphere(0.4), position: Vec3.make(0, -1, 0) }
])
```

Compound parts accept local positions and quaternion rotations. They share material, sensor settings, collision masks and one node. A part is a primitive or a hull. A round body that rolls over the seam between two parts can catch on it, so make the ground of one large box or of a mesh. For a sweep or overlap, pass `{ x, y, z, rotation }`. Omit the rotation for an axis-aligned query. The [queries](/guides/physics2d/#filtering-and-queries) return 3D points and normals.

### Draw a solid of your own

`Shape.hull(points)` is the smallest convex solid around its points, such as a rock, a wedge or a wing. The points are in metres from the place of the body.

```ts
const wedge = Body.fixed({ shape: Shape.hull([
  { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 1, z: 0 },
  { x: 0, y: 0, z: 1 }, { x: 2, y: 0, z: 1 }, { x: 2, y: 1, z: 1 }
]) })
```

A hull has no dents, so a hole or a notch between the points is filled. For an axe or a chair, join hulls with `Shape.compound`. Points inside the solid change nothing, but they are saved with the body.

A hull takes 4 to 256 points, and must be at least 1/100 as thick as it is long. For a thinner plate use `Shape.box`. Very thin hulls in a heap overlap by some centimetres and take long to rest. A ray can miss a hull that is smaller than about 6 cm, so use a primitive for something that small. Few points are better: each one adds to every checkpoint, and a model with thousands of vertices needs a simpler one for its body.

### Use the triangles of a level

`Shape.mesh` is a surface of triangles, such as a cave, a race track or hills. Bodies slide over its edges without a bump, and it stops them from both sides.

```ts
const valley = Body.fixed({ shape: Shape.mesh({
  // x, y and z of each vertex, in metres from the place of the body.
  vertices: [-5, 2, -5, -5, 2, 5, 0, 0, -5, 0, 0, 5, 5, 2, -5, 5, 2, 5],
  // Three vertices for each triangle, by their number from 0.
  triangles: [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]
}) })
```

These are the arrays of a glTF file and of a Three.js geometry, so pass `geometry.attributes.position.array` and `geometry.index.array`. A server has no geometry, so it needs the same numbers from your code or from a JSON file. `Shape.read(mesh)` gives the numbers back, for example to draw them.

A mesh has no inside, so only a fixed or a kinematic body takes one. The types refuse it for a dynamic body, a sensor, an area, a part of a compound and a query. `slide` walks over a mesh, but it does not move a body that is one. A question such as `overlap` finds a mesh only where its surface is.

Every tick saves the whole mesh, so its triangles cost time and bytes. This is a game with 50 crates on a server CPU:

| Triangles | A tick on a fixed mesh | On a kinematic one | A checkpoint |
| --- | --- | --- | --- |
| 2,048 | 0.8 ms | 1.7 ms | 0.8 MB |
| 10,082 | 1.7 ms | 3.7 ms | 2.7 MB |
| 49,928 | 6.7 ms | 13.6 ms | 12.2 MB |

- Stay below 10,000 triangles. Make a simpler mesh for the body than the one you draw.
- A player who joins gets a checkpoint in one packet, and the limit is 1 MiB by default. The game of the table reaches it at about 2,800 triangles, and a game with little but the mesh at about 3,800. Over WebRTC the limit is 256 KiB, which a mesh of about 800 triangles fills alone.
- Do not let a kinematic mesh overlap another mesh. Two of 5,000 triangles in the same place make a checkpoint of tens of megabytes.
- Let `slide` move a capsule or a sphere on a mesh. A box or a cylinder can stick on a slope.

**Some bodies fall through a mesh.** It has no thickness, and Rapier can lose the contact of a flat side that lies on it:

| Body dropped on hills | Fell through |
| --- | --- |
| Sphere, box, capsule, a cylinder of 0.5 m, a rock, a hull with at most 6 corners on each flat side | None |
| Hull with 8 corners on a flat side | 1 in 50 |
| Hull with 12 or more corners on a flat side | 1 in 5 |
| Cylinder thinner than 0.1 m, such as a coin | 1 in 50 |

So use `Shape.cylinder` for a barrel, at least 0.12 m high, or give a hull fewer corners. On the ground of a large box, none of them falls.

## Hundreds of bodies

For a crowd of equal bodies, such as a field of dominoes, put them in an [ECS world](/guides/ecs/). Describe the physics with `Physics3D.define({ lengthUnit, substeps })`, pass it to `World.define`, and add the world to a node, as [in 2D](/guides/physics2d/#hundreds-of-bodies). The node hears contacts with `heard(Physics3D.Contact)`.

In a world, the packed `Body.Pose` stores `x`, `y`, `z`, `qx`, `qy`, `qz` and `qw` as f32 columns. Use `Body.pose(position, rotation)` to teleport a body and `Body.rotation(pose)` to read a unit quaternion. Use `Body.motion(linear, angular)` to set all six columns of `Body.Velocity` or `Body.Impulse`. In a writing query, assign individual columns directly, for example `velocity.z = -2` or `impulse.angularY += 0.5`.

Run `pnpm run test:physics3d` to replay 300 recorded ticks in Chromium and exercise the Three.js controls. `pnpm run bench:physics3d` measures 600 simulation ticks with ECS, contacts and binary snapshots, then repeats those ticks from a checkpoint and checks the final state. Rendering and explicit JSON serialization are excluded from the timing.
