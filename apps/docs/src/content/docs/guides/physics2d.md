---
title: "2D physics and collisions"
topics: [physics/2d, rapier/2d, physics]
---

Define bodies and shapes with `arcadekit/physics/2d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit.

Add the 2D solver to your project.

```sh
pnpm add @dimforge/rapier2d-compat@0.21.0
```

Describe the physics with `Physics2D.define` and put the result in the `systems` of a scene. An entity with `Body.parts()` in its `has` is a body. Provide `Rapier2D.layer` once, to the program that runs the scene.

```ts
import { Effect } from "effect"
import { Entity, Scene, Session } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const Floor = Entity.make("Floor", {
  has: Body.parts(Body.fixed({ shape: Shape.box(12, 0.5) }))
})
const Ball = Entity.make("Ball", {
  has: Body.parts(Body.dynamic({ shape: Shape.circle(0.25), ccd: true }))
})

const Drop = Scene.simulation({
  name: "Drop", entities: [Floor, Ball], systems: [physics]
})
const DropLogic = Drop.logic({
  init({ world }) {
    world.spawn(Floor, { pose: { x: 0, y: -0.25 } })
    world.spawn(Ball, { pose: { x: 0, y: 5 } })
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

## Connecting game systems

```ts
const Bounce = Behavior.make("Bounce", {
  change: { velocity: Body.Velocity },
  accepts: [Physics2D.Touch],
  on: {
    Touch: ({ velocity }, { phase }) => {
      if (phase === "begin") velocity.y = 6
    }
  }
})
const Skater = Entity.make("Skater", {
  has: { ...Body.parts(), bounce: Bounce }
})
```

- Spread `Body.parts()` into the `has` of an entity. Pass it a body to give every entity of that kind the same one, or leave it out and pass `body` when you spawn. A scene with such an entity and no `Physics2D` in its `systems` does not compile. Each body has one collider. `Shape.box` takes full dimensions. `Shape.capsule` takes the straight section length and radius. Distances are metres, time is seconds and angles are radians.
- Set `Body.Velocity` for a dynamic or velocity-controlled kinematic body. Add to `Body.Impulse` for a one-shot linear or angular impulse on a dynamic body. A direct edit to `Body.Pose` teleports the body. Keep player control in the `intent` or `motion` phase and leave position integration to the solver.
- The system `Physics2D` in the `physics` phase synchronizes membership and component changes, consumes impulses once, advances equal substeps, then writes pose and velocity back to the ECS. Replacing `Body.Config` rebuilds the native body. Changes after physics reach the solver on the next tick.
- List `Physics2D.Touch` in the `accepts` of a behavior to hear what its own entity touches. The message carries `other`, `phase` and `sensor`.
- For a rule over all contacts, make a system in the `contacts` phase with `read: { physics: physics.frame }` and go through `physics.contacts`. Each record carries `a`, `b`, `phase`, `sensor` and a zero-based `substep`. A body can be gone by the time its `end` arrives. Check with `has(a)`. Records are ordered by substep and entity pair. A persisting pair produces one `stay` per tick. A short overlap can produce both `begin` and `end` in one tick.
- List `Physics2D.Contact` in the scene's `accepts` and handle `Contact` in `on` to act on contacts immediately after the solver returns. Emit a message of your own for parents and policies. Leave `Contact` out to read contacts only from the frame.

## Filtering and queries

Use `Groups.make(membership, filter)` to combine two 16-bit masks. Each collider's filter must accept at least one membership bit of its counterpart. A collider with `sensor: true` reports overlap without physical response.

Read `game.world(Drop)` for the last completed physics step, or read `physics.frame` in a rule. Before the first tick it has no contacts, and its queries find nothing. Cast directions are normalized. The optional final filter accepts `groups`, `exclude` (an entity id) and `sensors` (`"include"`, `"exclude"` or `"only"`).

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
