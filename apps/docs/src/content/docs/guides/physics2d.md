---
title: "2D physics and collisions"
topics: [physics/2d, rapier/2d, physics]
---

Define bodies and shapes with `arcadekit/physics/2d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

Add the 2D solver to your project.

```sh
pnpm add @dimforge/rapier2d-compat@0.21.0
```

Describe the physics with `Rapier2D.define` and pass the result to `World.define`. Provide its `layer` to the program that runs the scene.

```ts
import { Effect } from "effect"
import { Scene, Session } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Rapier2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })

const Drop = Scene.simulation({ name: "Drop", world: World.define(physics) })
const DropLogic = Drop.logic({
  init({ world }) {
    world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
    world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 5 }))
    return {}
  }
})

const run = Effect.gen(function*() {
  const game = Session.run(Session.local(DropLogic, { seats: 1 }))
  for (let i = 0; i < 90; i++) yield* game.tick()
  const frame = game.world(Drop)!.resource(physics.frame)
  for (const { a, b, phase } of frame.contacts) {
    console.log(phase, a.index, b.index, frame.manifolds(a, b))
  }
})

await Effect.runPromise(run.pipe(Effect.provide(physics.layer)))
```

`define` does not load the solver, so you can declare the definition, scenes, logic and views anywhere, including at the top of a module. `Session.run` and `Browser.run` must happen under the layer. A scene that starts, steps or queries its physics without the layer throws.

To keep a scene independent of the solver, build it inside the program from `yield* Physics2D.Engine` and provide `Rapier2D.layer(options)`. `Rapier2D.make(options)` returns the value of that service and runs its solver in the current scope.

The [landing example](../../../../../../examples/landing/landing.ts) declares its physics and scene at the top of a module. Its sensor detects the ball without stopping it. [The Canvas version](../../../../../../examples/landing/landing-canvas.ts) routes the first solid contact to a results scene. Run `Effect.runFork(play(element))` in a browser, focus the canvas and press Space on the results screen for another drop. Interrupt the fiber to release both host and solver.

## Connecting game systems

```ts
const level = World.define({
  components: [...physics.components, Player],
  resources: physics.resources,
  systems: [Steer, ...physics.systems, DetectLanding]
})
```

- Compose prefabs with `Prefab.make("Skater", { ...Body.parts, player: Player })` where `Player` is a tag. The solver tracks entities with all four parts. Each body has one collider. `Shape.box` takes full dimensions. `Shape.capsule` takes the straight section length and radius. Distances are metres, time is seconds and angles are radians.
- Set `Body.Velocity` for a dynamic or velocity-controlled kinematic body. Add to `Body.Impulse` for a one-shot linear or angular impulse on a dynamic body. A direct edit to `Body.Pose` teleports the body. Keep player control in `Phase.intent` or `Phase.motion` and leave position integration to Rapier.
- `Phase.physics` synchronizes membership and component changes, consumes impulses once, advances equal substeps, then writes pose and velocity back to the ECS. Replacing `Body.Config` rebuilds the native body. Changes after physics reach the solver on the next tick.
- In `Phase.contacts`, declare `read: { physics: physics.frame }` and inspect `$.resources.physics.contacts`. Each record carries `a`, `b`, `phase`, `sensor` and a zero-based `substep`. Resolve a reference with `world.resolve(a)`. A removed body can be absent by the time its `end` arrives. Events are ordered by substep and entity pair. A persisting pair produces one `stay` per tick. A short overlap can produce both `begin` and `end` in one tick.
- Declare `messages: [Physics2D.Contact]` on the scene and implement `update.Contact` to handle contacts immediately after the solver returns. Emit a gameplay event explicitly for parents and policies. Omit the message to read contacts only from the frame.

## Filtering and queries

Use `Groups.make(membership, filter)` to combine two 16-bit masks. Each collider's filter must accept at least one membership bit of its counterpart. A collider with `sensor: true` reports overlap without physical response.

Read `game.world(Drop)` for the last completed physics step, or `$.resources.physics` inside a system. Its initial contents are empty. Cast directions are normalized. The optional final filter accepts `groups`, `exclude` (an entity reference) and `sensors` (`"include"`, `"exclude"` or `"only"`).

| Frame method | Result |
| --- | --- |
| `raycast(origin, direction, distance, filter?)` | Nearest hit as an Effect `Option` with entity reference, distance, point, normal and sensor flag |
| `castShape(shape, pose, direction, distance, filter?)` | Nearest hit along a swept shape |
| `overlap(shape, pose, filter?)` and `point(position, filter?)` | Matching entity references sorted by index |
| `manifolds(a, b)` | Solid contact normals from `a` towards `b`, solver points and summed normal impulses in the last substep |

## Checkpoints and lifetime

Each published physics frame holds an immutable binary snapshot. The adapter reuses a working Rapier world and reloads it when stepping a rollback or querying an earlier frame. `game.checkpoint()` includes the solver bytes, entity mappings and contacts; `Session.run(value, { checkpoint })` opens it again, with matching logic, engine version and settings. Use only trusted local saves. The checksum detects accidental damage.

Programs that share a definition share its solver. When the last of them ends, the native world and event queue are freed. Saved states can still be serialized. Stepping and spatial queries work again once a program provides the layer. Use `pnpm run bench:physics` to time 128 dynamic bodies and verify 300 ticks of replay from a checkpoint. Timings include ECS synchronization, contact processing and snapshot capture. Rendering and explicit JSON encoding are outside the timed loop.
