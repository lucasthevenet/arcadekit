---
title: "2D physics and collisions"
topics: [physics/2d, rapier/2d, physics]
---

Define bodies and shapes with `arcadekit/physics/2d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

Add the 2D solver to your project.

```sh
pnpm add @dimforge/rapier2d-compat@0.21.0
```

Describe the physics with `Physics2D.define` and pass the result to `World.define`. Provide `Rapier2D.layer` once, to the program that runs the scene.

```ts
import { Effect } from "effect"
import { Scene, Session } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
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
  const game = yield* Session.run(Session.local(DropLogic, { seats: 1 }))
  for (let i = 0; i < 90; i++) yield* game.tick()
  const frame = game.world(Drop)!.resource(physics.frame)
  for (const { a, b, phase } of frame.contacts) {
    console.log(phase, a.index, b.index, frame.manifolds(a, b))
  }
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier2D.layer)))
```

The definition names no solver, so you can declare it, the scenes, the logic and the views at the top of a module. A scene with physics requires the service `Physics2D.Engine`, which the layer provides. `Session.run`, `Browser.run`, `Story.simulate` and `Replay.run` pass that requirement on to your program. If you forget the layer, the program does not compile.

The layer takes no options. One layer serves every world of the program, and each world keeps its own gravity and substeps.

The [landing example](../../../../../../test/fixtures/landing/landing.ts) declares its scene this way. Its sensor detects the ball without stopping it. [The Canvas version](../../../../../../test/fixtures/landing/landing-canvas.ts) routes the first solid contact to a results scene. Run `Effect.runFork(play(element))` in a browser, focus the canvas and press Space on the results screen for another drop. Interrupt the fiber to release both host and solver.

## Connecting game systems

```ts
const level = World.define({
  components: [...physics.components, Player],
  resources: physics.resources,
  systems: [Steer, ...physics.systems, DetectLanding]
})
```

- Compose prefabs with `Prefab.make("Skater", { ...Body.parts, player: Player })` where `Player` is a tag. The solver tracks entities with all four parts. Each body has one collider. `Shape.box` takes full dimensions. `Shape.capsule` takes the straight section length and radius. Distances are metres, time is seconds and angles are radians.
- Set `Body.Velocity` for a dynamic or velocity-controlled kinematic body. Add to `Body.Impulse` for a one-shot linear or angular impulse on a dynamic body. A direct edit to `Body.Pose` teleports the body. Keep player control in `Phase.intent` or `Phase.motion` and leave position integration to the solver.
- The system `Physics2D` in `Phase.physics` synchronizes membership and component changes, consumes impulses once, advances equal substeps, then writes pose and velocity back to the ECS. Replacing `Body.Config` rebuilds the native body. Changes after physics reach the solver on the next tick.
- In `Phase.contacts`, declare `read: { physics: physics.frame }` and inspect `$.resources.physics.contacts`. Each record carries `a`, `b`, `phase`, `sensor` and a zero-based `substep`. Resolve a reference with `world.resolve(a)`. A removed body can be absent by the time its `end` arrives. Records are ordered by substep and entity pair. A persisting pair produces one `stay` per tick. A short overlap can produce both `begin` and `end` in one tick.
- List `Physics2D.Contact` in the scene's `accepts` and handle `Contact` in `on` to act on contacts immediately after the solver returns. Emit a message of your own for parents and policies. Leave `Contact` out to read contacts only from the frame.

## Filtering and queries

Use `Groups.make(membership, filter)` to combine two 16-bit masks. Each collider's filter must accept at least one membership bit of its counterpart. A collider with `sensor: true` reports overlap without physical response.

Read `game.world(Drop)` for the last completed physics step, or `$.resources.physics` inside a system. Before the first tick it has no contacts, and its queries find nothing. Cast directions are normalized. The optional final filter accepts `groups`, `exclude` (an entity reference) and `sensors` (`"include"`, `"exclude"` or `"only"`).

| Frame method | Result |
| --- | --- |
| `raycast(origin, direction, distance, filter?)` | Nearest hit as an Effect `Option` with entity reference, distance, point, normal and sensor flag |
| `castShape(shape, pose, direction, distance, filter?)` | Nearest hit along a swept shape |
| `overlap(shape, pose, filter?)` and `point(position, filter?)` | Matching entity references sorted by index |
| `manifolds(a, b)` | Solid contact normals from `a` towards `b`, solver points and summed normal impulses in the last substep |

## Checkpoints and lifetime

Each published physics frame holds an immutable binary snapshot. The adapter keeps the 32 Rapier worlds it used last, so scenes and matches that tick in turn each have their own. It restores a world from its snapshot to step a rollback or query an earlier frame. `game.checkpoint()` includes the solver bytes, entity mappings and contacts. Pass it as `resume` to `Session.local` to continue from it. The scene must have the same logic, settings and solver version. If they differ or the bytes are damaged, `Session.run` fails with `InvalidCheckpoint`. Use only trusted local saves. The checksum detects accidental damage.

A world that has not ticked yet saves its settings alone.

A session uses the solver of the program that opened it. When that program ends, the solver is freed. `game.checkpoint()` still works, but ticks and queries throw. To continue, open the checkpoint in a program that has the layer. Use `pnpm run bench:physics` to time 128 dynamic bodies and verify 300 ticks of replay from a checkpoint. Timings include ECS synchronization, contact processing and snapshot capture. Rendering and explicit JSON encoding are outside the timed loop.

## Use another solver

`Physics2D.Engine` is an Effect service, and `Rapier2D.layer` is one layer that provides it. Your own layer needs three members.

| Member | What it does |
| --- | --- |
| `version` | Names the solver and its version. It is saved with every world, and a world from another version is refused. |
| `step(settings, previous, rows, dt)` | Advances the bodies by one tick. It writes poses and velocities to `rows` and returns a snapshot. `previous` is `undefined` on the first tick. |
| `restore(settings, snapshot)` | Loads a snapshot and returns the queries over it. It throws if the snapshot is not valid. |

A snapshot is plain data: the version, the solver's bytes, the link from each entity to its body, and the contacts. Never change a snapshot you returned. A rollback steps from it again.
