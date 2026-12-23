---
title: "3D physics and collisions"
topics: [physics/3d, rapier/3d, physics]
---

Define bodies and shapes with `arcadekit/physics/3d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

Add the 3D solver to your project.

```sh
pnpm add @dimforge/rapier3d-compat@0.21.0
```

[Domino Run](../../../../../../examples/dominoes/dominoes.ts) runs headlessly. Its [Three.js board](../../../../../../examples/dominoes/dominoes-three.ts) draws the tiles. Its [HTML view](../../../../../../examples/dominoes/dominoes-view.ts) uses Effect UI for the buttons and counters. Both use the same scene logic.

```ts
const DominoRunView = Browser.scene(DominoRunLogic).make({
  view: (h, model) => h.section(
    h.place(Angle),
    h.viewport(Board, { label: "Domino Run" }),
    h.button.disabled(model.running).on("click", new Push()).children("Push first tile"),
    h.button.on("click", new Restart()).children("Reset"),
    h.output(String(model.fallen))
  )
})
yield* Browser.run(Browser.game(DominoRunView), panel, { actions: [Tabletop] })
```

The host advances the simulation once per fixed tick. The Three.js viewport draws the tiles, and the HTML controls are a second view of the same scene. A timer overlays the canvas with CSS and lets pointer events reach the board. The camera toggle is a local scene that the view places beside the board. The Three.js view reads it through its own `uses`, so turning the camera stays out of physics recordings.

```ts
import { Effect, Option } from "effect"
import { Scene } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier3D } from "@arcadekit/rapier/3d"

const physics = Rapier3D.define({ substeps: 2 })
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

const run = Effect.sync(() => {
  const story = Story.simulate(TumbleLogic)
  story.tick(90)
  const frame = story.world(Tumble)!.resource(physics.frame)
  const hit = frame.raycast(Vec3.make(0, 8, 0), Vec3.make(0, -1, 0), 12)
  if (Option.isSome(hit)) console.log(hit.value.entity, hit.value.point)
})

await Effect.runPromise(run.pipe(Effect.provide(physics.layer)))
```

`Rapier3D.define` does not load the solver, so you can declare the definition, scenes, logic and views anywhere, including at the top of a module. `Session.run`, `Browser.run` and `Story.simulate` must happen under the layer. Keep it provided for the entire session, including restores and historical queries.

To keep a scene independent of the solver, build it inside the program from `yield* Physics3D.Engine` and provide `Rapier3D.layer(options)`. Domino Run works this way. `Rapier3D.make(options)` returns the value of that service and runs its solver in the current scope.

The same [physics phase, contact ordering, groups and snapshot rules](/guides/physics2d/#connecting-game-systems) apply in 3D. The default gravity is `{ x: 0, y: -9.81, z: 0 }`. A restore requires matching dimension, Rapier version and settings.

Set `lengthUnit` to the typical size of a dynamic body in metres (default `1`). Rapier uses it to scale contact prediction and solver tolerances. [Domino Run](../../../../../../examples/dominoes/dominoes.ts) uses `lengthUnit: 0.05` for 5 cm tiles, keeping the prediction distance smaller than the gap between neighbours. Gravity and the simulation clock stay the same.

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

Compound parts accept local positions and quaternion rotations. They share material, sensor settings, collision masks and one entity reference. Parts must be primitives. For a sweep or overlap, pass either a packed pose or `{ x, y, z, rotation }`. Omit the rotation for an axis-aligned query. The [frame methods](/guides/physics2d/#filtering-and-queries) return 3D points and normals. To handle contacts in scene logic, declare `messages: [Physics3D.Contact]` on the scene and implement `update.Contact`.

Run `pnpm run test:physics3d` to replay 300 recorded ticks in Chromium and exercise the Three.js controls. `pnpm run bench:physics3d` measures 600 simulation ticks with ECS, contacts and binary snapshots, then repeats those ticks from a checkpoint and checks the final state. Rendering and explicit JSON serialization are excluded from the timing.
