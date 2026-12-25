---
title: "3D physics and collisions"
topics: [physics/3d, rapier/3d, physics]
---

Define bodies and shapes with `arcadekit/physics/3d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

Add the 3D solver to your project.

```sh
pnpm add @dimforge/rapier3d-compat@0.21.0
```

Use `Story.simulate` to step the world without a renderer. Drop a crate onto a floor and cast a ray to check what it hits.

```ts
import { Effect, Option } from "effect"
import { Scene } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Physics3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier3D } from "@arcadekit/rapier/3d"

const physics = Physics3D.define({ substeps: 2 })
const floor = Body.fixed({ shape: Shape.box(10, 0.5, 10) })
const crate = Body.dynamic({ shape: Shape.box(1, 1, 1), friction: 0.7, ccd: true })

const Tumble = Scene.simulation({ name: "Tumble", world: World.define(physics) })
const TumbleLogic = Tumble.logic({
  init({ world }) {
    world.spawn(Body.prefab, Body.at(floor, Vec3.make(0, -0.25, 0)))
    world.spawn(Body.prefab, Body.at(crate, {
      x: 0, y: 3, z: 0,
      rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 4),
      angular: Vec3.make(0, 0, 1)
    }))
    return {}
  }
})

const run = Effect.gen(function*() {
  const story = yield* Story.simulate(TumbleLogic)
  story.tick(90)
  const frame = story.world(Tumble)!.resource(physics.frame)
  const hit = frame.raycast(Vec3.make(0, 8, 0), Vec3.make(0, -1, 0), 12)
  if (Option.isSome(hit)) console.log(hit.value.entity, hit.value.point)
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier3D.layer)))
```

The definition names no solver, so you can declare it, the scenes, the logic and the views at the top of a module. Provide `Rapier3D.layer` once, where the program runs. If you forget it, the program does not compile. Keep it provided for the entire session, including restores and queries on earlier frames.

The same [physics phase, contact ordering, groups and snapshot rules](/guides/physics2d/#connecting-game-systems) apply in 3D. The default gravity is `{ x: 0, y: -9.81, z: 0 }`. A restore requires the same dimension, solver version and settings.

Set `lengthUnit` to the typical size of a dynamic body in metres (default `1`). Rapier uses it to scale contact prediction and solver tolerances. For 5 cm tiles, set `lengthUnit: 0.05` to keep the prediction distance smaller than the gap between neighbours. Gravity and the simulation clock stay the same.

## Poses and motion

The packed `Body.Pose` stores `x`, `y`, `z`, `qx`, `qy`, `qz` and `qw` as f32 columns. Use `Body.pose(position, rotation)` to teleport a body and `Body.rotation(pose)` to read a unit quaternion. For a Three.js node pass `position: Vec3.toTuple(pose)` and `quaternion: Quat.toTuple(Body.rotation(pose))`. The solver owns world-space poses. Parent transforms and visual scale do not change a collider.

`Body.at` accepts initial linear velocity as `vx`, `vy`, `vz` and angular velocity as a vector in radians per second. Use `Body.motion(linear, angular)` to set all six columns of `Body.Velocity` or `Body.Impulse`. In a writing query, assign individual columns directly, for example `velocity.z = -2` or `impulse.angularY += 0.5`. Only dynamic bodies accept impulses. The physics phase consumes them once, including when a tick has multiple substeps.

## Shapes and contacts

Each body has one collider. Use `Shape.sphere(radius)`, `Shape.box(width, height, depth)`, `Shape.capsule(length, radius)`, `Shape.cylinder(height, radius)` or `Shape.cone(height, radius)`. All dimensions are full lengths in metres. The last three use local Y as their axis. Capsule length measures the straight section.

```ts
const dumbbell = Shape.compound([
  { shape: Shape.cylinder(2, 0.12) },
  { shape: Shape.sphere(0.4), position: Vec3.unitY },
  { shape: Shape.sphere(0.4), position: Vec3.make(0, -1, 0) }
])
```

Compound parts accept local positions and quaternion rotations. They share material, sensor settings, collision masks and one entity reference. Parts must be primitives. For a sweep or overlap, pass either a packed pose or `{ x, y, z, rotation }`. Omit the rotation for an axis-aligned query. The [frame methods](/guides/physics2d/#filtering-and-queries) return 3D points and normals. The `impulse` of `manifolds` is 0 where several parts of a compound touch, because Rapier does not tell it there. To handle contacts in scene logic, list `Physics3D.Contact` in the scene's `accepts` and handle `Contact` in `on`.

## Ground with hills

`Shape.heightfield` makes ground from a grid of heights. It calls `height` once for every corner of the grid. Give the shape to a fixed body.

```ts
import { Scalar } from "arcadekit/math"

const height = (x: number, z: number) => 2 * Scalar.sin(x / 6) + Scalar.cos(z / 9)
const hills = Shape.heightfield({ width: 64, depth: 64, columns: 64, rows: 64, height })

const Hike = Scene.simulation({ name: "Hike", world: World.define(physics) })
const HikeLogic = Hike.logic({
  init({ world }) {
    world.spawn(Body.prefab, Body.at(Body.fixed({ shape: hills, friction: 0.8 }), Vec3.zero))
    world.spawn(Body.prefab, Body.at(crate, { x: 5, y: height(5, 8) + 2, z: 8 }))
    return {}
  }
})
```

`width` and `depth` are full sizes in metres along X and Z. `columns` and `rows` count the cells along them. The origin of the body is in the middle of the grid, and `height` gets and returns metres in the body's local space.

- **Spawn everything above the ground.** It is a surface without an inside. A body that starts below it falls out of the world.
- **Use one field for the whole ground.** Bodies bump over the seam between two fields side by side.
- **Choose cells about as large as the bodies on them, or larger.** On smaller ones a box can creep along and never sleep, and every save gets larger. A box of 20 m on cells of 25 cm can take over 40 ms a tick and make a save of 8 MiB.
- **Let fast things be spheres or capsules.** They stay on the ground up to about 50 metres per second. A box or a cylinder now and then falls through from about 40, and a cone already after a drop of a few metres. `ccd` does not change that. Up to 20 metres per second, more `substeps` make it rarer. In a world with a height field, a cylinder or a cone can also bump into an edge that it would only just have missed.
- **Raise `substeps` for thin things.** A coin, a plate or a plank under about 5 cm now and then falls through even from half a metre. With `substeps: 4` that hardly ever happens.
- **Only `Body.fixed` takes a height field.** It cannot be a sensor, a part of a compound or the shape of a sweep or an overlap.
- **Sensors see it only when they are balls.** Any other sensor on the ground gets no contact with it, and `point` never finds it. Rays, sweeps, overlaps and characters do. To ask whether something touches the ground, use `overlap`.
- **It reports no `impulse`.** `manifolds` has the points and the normal of a contact with it, but an impulse of 0. To tell how hard a body landed, use the speed it had one tick earlier.

To change the ground during a game, give the body another field. What rests on it wakes up and settles again. When the ground rises, move the bodies on it up in the same tick. One that ends up deep in the ground stays stuck there or falls out of the world.

### Draw the same triangles

Every cell is two triangles. The cut runs from the corner with the smallest X and the largest Z to the corner with the largest X and the smallest Z. Cut your mesh the same way, or bodies seem to sink into the slopes or float above them. A `PlaneGeometry` of Three.js that is turned flat already has this cut.

```ts
import { PlaneGeometry } from "three"

const { width, depth, columns, rows } = hills
const geometry = new PlaneGeometry(width, depth, columns, rows).rotateX(-Math.PI / 2)
const corners = geometry.getAttribute("position")
for (let i = 0; i < corners.count; i++) corners.setY(i, height(corners.getX(i), corners.getZ(i)))
geometry.computeVertexNormals()
```

Create it once and pass it to `h.mesh` with your own material. The [collision overlay](/guides/profiling/) of the inspector shows the ground as a coarse grid.

### Choose a size

A field can have up to 65,536 cells, for example 256 by 256. Every tick saves the whole ground again, so more cells cost time and memory even while nothing moves. The table is for ten bodies that stay awake on 64 by 64 metres, with one substep. The times are medians of a run in Node and depend on the machine.

| Ground | One tick | One save | First packet online |
| --- | --- | --- | --- |
| A flat box | 0.3 ms | 33 KiB | 34 KiB |
| 32 × 32 cells | 0.6 ms | 73 KiB | 70 KiB |
| 64 × 64 cells | 0.7 ms | 148 KiB | 136 KiB |
| 128 × 128 cells | 1.0 ms | 439 KiB | 374 KiB |
| 256 × 256 cells | 1.8 ms | 1434 KiB | 1291 KiB |

### Play on it online

Every player calculates the ground, and all of them must get the same heights. Use `Scalar.sin`, `Scalar.cos` and the other functions of [`arcadekit/math`](/guides/math/). The last digit of `Math.sin` can differ from browser to browser, and one digit is enough to end the match with a desync.

A player who joins later receives the ground in their first packet, together with the rest of the world. That packet has a [limit](/guides/server/#bound-network-work). With ten bodies, 200 by 200 cells fit into the 1 MiB of a WebSocket and 90 by 90 into the 256 KiB of a WebRTC link. Leave room for your own models and more bodies. When the packet does not fit, nobody can join, and 256 by 256 cells fit neither.

Run `pnpm run test:physics3d` to replay 300 recorded ticks in Chromium and exercise the Three.js controls. `pnpm run bench:physics3d` measures 600 simulation ticks with ECS, contacts and binary snapshots, then repeats those ticks from a checkpoint and checks the final state. Rendering and explicit JSON serialization are excluded from the timing.
