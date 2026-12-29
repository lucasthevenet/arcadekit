---
title: "3D physics and collisions"
topics: [physics/3d, jolt/3d, physics]
---

Define bodies and shapes with `arcadekit/physics/3d`. To simulate them with [Jolt](https://github.com/jrouwe/JoltPhysics), install the matching version of [`@arcadekit/jolt`](../../../../../../packages/jolt/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

```sh
pnpm add @arcadekit/jolt
```

`Body3D.make` turns the node that is being made into a body. Use `Story.simulate` to run the game without a renderer. Drop a crate onto a floor and cast a ray to check what it hits.

```ts
import { Effect, Option } from "effect"
import { Node } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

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

await Effect.runPromise(run.pipe(Effect.provide(Jolt3D.layer)))
```

A body names no solver, so you can declare the nodes and the views at the top of a module. Provide `Jolt3D.layer` once, where the program runs. If you forget it, the program does not compile. Keep it provided for the entire session, including restores and queries on earlier ticks.

A body in 3D has the same members as one [in 2D](/guides/physics2d/#move-a-body), and areas, contacts, groups and snapshots follow the same rules. The default gravity is `{ x: 0, y: -9.81, z: 0 }`. A restore requires the same dimension, solver version and settings.

Set `lengthUnit` in `Body3D.setup` to the typical size of a dynamic body in metres (default `1`). Jolt uses it to scale how far it looks ahead for contacts, how deep bodies may overlap, and how slow a body has to be to sleep or to stop bouncing. For 5 cm tiles, set `lengthUnit: 0.05`, so that it looks less far ahead than the gap between neighbours. Gravity and the simulation clock stay the same.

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

Compound parts accept local positions and quaternion rotations. They share material, sensor settings, collision masks and one node. A part is a primitive or a hull. Bodies roll and slide over the seams between parts, and over those between the boxes of a floor. For a sweep or overlap, pass `{ x, y, z, rotation }`. Omit the rotation for an axis-aligned query. The [queries](/guides/physics2d/#filtering-and-queries) return 3D points and normals.

### Draw a solid of your own

`Shape.hull(points)` is the smallest convex solid around its points, such as a rock, a wedge or a wing. The points are in metres from the place of the body.

```ts
const wedge = Body.fixed({ shape: Shape.hull([
  { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 1, z: 0 },
  { x: 0, y: 0, z: 1 }, { x: 2, y: 0, z: 1 }, { x: 2, y: 1, z: 1 }
]) })
```

A hull has no dents, so a hole or a notch between the points is filled. For an axe or a chair, join hulls with `Shape.compound`. Points inside the solid change nothing, but they are saved with the body.

A hull takes 4 to 256 points, and must be at least 1/100 as thick as it is long. For a thinner plate use `Shape.box`. Thin plates in a heap can overlap by 2 or 3 centimetres. Few points are better: each one adds to every checkpoint, and a model with thousands of vertices needs a simpler one for its body.

### Use the triangles of a level

`Shape.mesh` is a surface of triangles, such as a cave or a race track. For ground with hills, use a [heightfield](#make-ground-with-hills), which is much smaller in a checkpoint. Bodies slide over its edges without a bump, and it stops them from both sides.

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

Every checkpoint holds the whole mesh, so its triangles cost time and bytes. This is a game with 50 crates on a server CPU:

| Triangles | A tick on a fixed mesh | On a kinematic one | A checkpoint |
| --- | --- | --- | --- |
| None | 0.3 ms | | 0.04 MB |
| 2,048 | 0.5 ms | 0.6 ms | 0.17 MB |
| 10,082 | 0.7 ms | 0.8 ms | 0.57 MB |
| 49,928 | 0.8 ms | 0.8 ms | 2.5 MB |

- Make a simpler mesh for the body than the one you draw.
- A player who joins gets a checkpoint in one packet, and the limit is 1 MiB by default. A triangle takes about 49 bytes, so a mesh of about 20,000 reaches it. Over WebRTC the limit is 256 KiB, which a mesh of about 5,000 triangles fills alone.

A mesh has no thickness, so a very thin body can fall through it. Of 413 coins of 2 cm that were dropped on hills, 4 fell through. No coin of 5 cm did, and nothing about half a metre high of any other shape. On the ground of a large box, none of them falls. Two meshes that touch do not report a contact.

### Make ground with hills

`Shape.heightfield` is ground from a grid of square cells, with a height for each corner. This land is 200 m long and 120 m wide, and the place of the body is in its middle:

```ts
import { Noise, Vec3 } from "arcadekit/math"

const hills = Shape.heightfield({
  cell: 1, columns: 200, rows: 120,
  height: (x, z) => 6 * Noise.simplex(7, { size: 60, octaves: 4 }, x, z)
})
const body = yield* Body3D.make(Body.fixed({ shape: hills, friction: 0.8 }), Vec3.zero)
```

`height` also gets the number of the column and of the row, for heights from a picture: `(_x, _z, column, row) => pixels[row * 201 + column]! * 0.1`. Return `null` for a hole, such as the mouth of a cave. A hole is at least two cells wide, because every triangle at that corner is gone.

`Shape.groundAt` gives the height and the normal at a place. It needs no solver, so use it in `make` to put a tree or a player on the ground. A `raycast` finds nothing before the first tick.

```ts
const { height, normal } = Option.getOrThrow(Shape.groundAt(hills, { x: 12, z: -30 }))
```

The place and the answer are in the space of the body. If the body is not at the origin, take its position off first.

To dig a crater, give the body the ground with other heights. This one is 4 m deep, at `hit`:

```ts
const { shape } = yield* body.definition.get
if (shape.kind === "heightfield") {
  yield* body.definition.set(Body.fixed({
    friction: 0.8,
    shape: Shape.sculpt(shape, (height, x, z) => height === null ? null : height - Math.max(0, 4 - Vec3.distance({ x, y: 0, z }, { ...hit, y: 0 })))
  }))
}
```

To draw it, make a geometry from `Shape.read(hills)`: `vertices` is its `position`, and `triangles` its index. They are the triangles of a Three.js `PlaneGeometry` that lies flat. Take the shape from `body.definition`, so that the picture shows each crater.

A heightfield follows the rules of a mesh. Only a fixed or a kinematic body takes one, and `slide` walks over it. It has at most 1,024 cells along a side. With cells of 1 m a height is kept to 1 mm up to 32 m, and to 2 mm up to 64 m.

Every checkpoint holds the ground here too. This is a game with ten crates:

| Cells | A checkpoint | The same as a mesh |
| --- | --- | --- |
| 64 × 64 | 0.03 MB | 0.4 MB |
| 128 × 128 | 0.1 MB | 1.6 MB |
| 256 × 256 | 0.4 MB | |

- A player can join with up to 440 × 440 cells at the default limit of 1 MiB, and with 216 × 216 at the 256 KiB of WebRTC. Leave room for the rest of your game.
- Use one ground for the whole land. Where two bodies meet, what slides over the border can hop by some centimetres. That is so for meshes and boxes too.
- Ground that rises can bury a body. If it rises by more than half the height of the body, move the body up in the same tick.
- Digging costs time in its tick: about 4 ms at 128 × 128 cells, and 14 ms at 256 × 256.

## Hundreds of bodies

For a crowd of equal bodies, such as a field of dominoes, put them in an [ECS world](/guides/ecs/). Describe the physics with `Physics3D.define({ lengthUnit, substeps })`, pass it to `World.define`, and add the world to a node, as [in 2D](/guides/physics2d/#hundreds-of-bodies). The node hears contacts with `heard(Physics3D.Contact)`.

In a world, the packed `Body.Pose` stores `x`, `y`, `z`, `qx`, `qy`, `qz` and `qw` as f32 columns. Use `Body.pose(position, rotation)` to teleport a body and `Body.rotation(pose)` to read a unit quaternion. Use `Body.motion(linear, angular)` to set all six columns of `Body.Velocity` or `Body.Impulse`. In a writing query, assign individual columns directly, for example `velocity.z = -2` or `impulse.angularY += 0.5`.

## Move from Rapier

3D physics ran on Rapier before. A game keeps its bodies, shapes, joints, queries and settings, and changes where the program provides the layer.

1. Run `pnpm add @arcadekit/jolt` and `pnpm remove @dimforge/rapier3d-compat`. Remove `@arcadekit/rapier` too if the game has no 2D physics.
2. Replace `Rapier3D` from `@arcadekit/rapier/3d` with `Jolt3D` from `@arcadekit/jolt/3d`.
3. Play the game. Bodies fall, slide and stack a little differently, so a jump or a tower that was tuned to the centimetre can need new numbers. Small bodies that hit each other fast, such as dominoes, need more `substeps` to fall as fast.

Saves, checkpoints and replays from before do not load, and `Session.run` fails with `InvalidCheckpoint`. A checkpoint holds the game and also the private memory of the solver, such as the forces in each contact. That memory is what lets every page of a match go on with the same bytes, and only the solver and version that wrote it can read it.

## Test and measure

Run `pnpm run test:physics3d` to replay 300 recorded ticks in Chromium and exercise the Three.js controls. `pnpm run bench:physics3d` measures 600 simulation ticks with ECS, contacts and binary snapshots, then repeats those ticks from a checkpoint and checks the final state. Rendering and explicit JSON serialization are excluded from the timing.
