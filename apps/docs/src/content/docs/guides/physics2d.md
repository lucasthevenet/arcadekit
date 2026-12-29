---
title: "2D physics and collisions"
topics: [physics/2d, rapier/2d, jolt/2d, physics]
---

Define bodies and shapes with `arcadekit/physics/2d`. To simulate them with Rapier, install the matching version of [`@arcadekit/rapier`](../../../../../../packages/rapier/README.md) alongside `arcadekit` and `effect`. For a PR snapshot, use the core and adapter URLs from the same commit. [Jolt](#choose-a-solver) runs the same games.

Add the 2D solver to your project.

```sh
pnpm add @dimforge/rapier2d-compat@0.21.0
```

`Body2D.make` turns the node that is being made into a body. Provide `Rapier2D.layer` once, to the program that runs the game.

```ts
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

class Floor extends Node.Service<Floor>()("Floor", {
  make: Effect.gen(function*() {
    yield* Body2D.make(Body.fixed({ shape: Shape.box(12, 0.5) }), { x: 0, y: -0.25 })
  })
}) {}

const rubber = Body.dynamic({ shape: Shape.circle(0.25), restitution: 0.5, ccd: true })

class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.gen(function*() {
    const body = yield* Body2D.make(rubber, { x: 0, y: 5 })
    const bounces = yield* Node.state(0)
    yield* Node.connect(body.entered, () => bounces.update(n => n + 1))
    return { pose: body.pose.get, bounces: bounces.get }
  })
}) {}

class Drop extends Node.Service<Drop>()("Drop", {
  make: Effect.gen(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
    yield* Floor.add("Floor")
    return yield* Ball.add("Ball")
  })
}) {}
const Game = Node.simulation(Drop)

const run = Effect.gen(function*() {
  const session = yield* Session.run(Game)
  for (let i = 0; i < 300; i++) yield* session.tick()
  console.log(session.read(ball => ball.bounces)) // 2
  console.log(session.read(ball => ball.pose).y.toFixed(2)) // 0.25
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier2D.layer)))
```

A body names no solver, so you can declare the nodes and the views at the top of a module. A game with a body requires the service `Physics2D.Engine`, which the layer provides. `Session.run`, `Browser.run`, `Story.simulate` and `Replay.run` pass that requirement on to your program. If you forget the layer, the program does not compile.

The layer takes no options. One layer serves every game of the program, and each game keeps its own gravity and substeps. Only the root of a game calls `Body2D.setup`, before it adds a body. Without it, gravity is 9.81 downwards and each tick is one step of the solver. On a canvas `y` grows downwards, so use a positive gravity there or flip the drawing.

## Choose a solver

Two layers run the same games in 2D. To use Jolt, install [`@arcadekit/jolt`](../../../../../../packages/jolt/README.md), which has no peer, and replace the layer.

```ts
import { Jolt2D } from "@arcadekit/jolt/2d"

await Effect.runPromise(run.pipe(Effect.provide(Jolt2D.layer)))
```

| | `Rapier2D.layer` | `Jolt2D.layer` |
| --- | --- | --- |
| Boxes that slide over a floor of tiles | Catch on the seams and stop or tumble | Slide on |
| Planks of 2 cm dropped on a polygon of hills | 61 of 300 fall through | None falls through |
| `slide` with steps of at most 30 cm | A capsule can stop at 20 cm, and climbs 31 cm when it is fast | Climbs 29 cm and stops at 31 cm |
| Bytes of the solver in each saved tick, for 500 boxes | 514 kB | 131 kB |
| A box under one that weighs 100 times as much | Sinks 0.9 cm | Sinks 1.2 cm |
| A tick with 500 balls | 1.9 ms | 3.3 ms |
| A tick with 500 boxes | 2.0 ms | 2.4 ms |
| A tick with 500 bodies that have a notch | 8.0 ms | 6.3 ms |
| Download, compressed | 1.3 MB | 0.5 MB, shared with 3D |

The times were measured in Node on one machine, with one substep. Bodies fall, slide and stack a little differently with each, so play the game again after a change. A save, a checkpoint or a replay opens only with the solver that wrote it. All pages of a match need the same one.

## Move a body

Distances are metres, time is seconds and angles are radians. `Shape.box` takes full dimensions. `Shape.capsule` takes the straight section length and radius. A node has one body, and a body has one collider. Add a child node for a second body.

| Member of the body | Use |
| --- | --- |
| `pose` | Where it is in the game. `set` it to teleport the body. |
| `velocity` | How it moves, as `x`, `y` and `angular`. Set it for a dynamic body or a kinematic platform. |
| `push(impulse)` | Add a one-shot linear or angular impulse to a dynamic body. |
| `slide(velocity)` | Move a kinematic body along what is in its way. See [Joints and character movement](/guides/constraints/). |
| `definition` | What it is made of. Set it for a new shape or other groups. |
| `entered`, `exited` | Signals that say which body starts or stops touching this one. |
| `touching` | The bodies that touch it now. |

The solver runs once per tick, after every `Node.process`. So a push counts in the same tick, and a handler reads the pose that the last tick ended with. A body moves by itself. The node above does not carry it, but the nodes below it go where it goes.

`entered` gives a reference to the other node. `Node.part` finds the node of a class there: the one that was touched, or a child of it. So a mine does not need to know what stepped on it, only whether that has a `Health`.

```ts
import { Option } from "effect"

class Health extends Node.Service<Health>()("Health", {
  make: Effect.fn(function*({ max }: { readonly max: number }) {
    const points = yield* Node.state(max)
    return { points: points.get, damage: (n: number) => points.update(now => now - n) }
  })
}) {}

class Mine extends Node.Service<Mine>()("Mine", {
  make: Effect.fn(function*({ x }: { readonly x: number }) {
    const body = yield* Body2D.make(Body.fixed({ shape: Shape.box(1, 0.2) }), { x, y: 0.1 })
    yield* Node.connect(body.entered, Effect.fn(function*(other) {
      const health = yield* Node.part(other, Health)
      if (Option.isNone(health)) return
      yield* health.value.damage(2)
      yield* Node.free
    }))
  })
}) {}
```

A body that is freed does not send `exited`. To count what is on a scale, ask for `touching`.

## Draw a shape of your own

`Shape.polygon` makes a solid from its outline. Use it for a slope, for hills, or for a body with a notch. The points are in metres from the place of the body, and they can go around it either way.

```ts
class Hill extends Node.Service<Hill>()("Hill", {
  make: Effect.asVoid(Body2D.make(Body.fixed({
    shape: Shape.polygon([{ x: -8, y: -2 }, { x: 8, y: -2 }, { x: 8, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 1.5 }, { x: -3, y: 0 }, { x: -8, y: 0 }])
  }), { x: 0, y: 0 }))
}) {}

const hook = Body.dynamic({
  shape: Shape.polygon([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 0, y: 2 }])
})
```

- An outline has 3 to 1,024 points and does not cross or touch itself. The last point is not the first one again. When an outline is wrong, the error names the points.
- A body turns around the middle of its mass, wherever its points are. Its `pose` is the place that the points are measured from.
- Every kind of body can have a polygon, and so can an area, `slide` and the queries below.
- A convex polygon costs about as much as a box. With Rapier, any other one costs more. It cuts it into triangles, and then restores the whole world on each tick, so that a match stays in sync. With 50 boxes on hills of 62 points, a tick takes 1.1 ms and not 0.5. With 200 boxes it takes 2.8 ms and not 1.6.
- With Rapier, make the ground one polygon, not a row of bodies. A body that slides over the seam between two bodies can catch on it. A fixed or kinematic polygon has no seams inside.
- A dynamic polygon with notches can still catch a ball that rolls over it, and thin tips sink a few centimetres into each other in a pile.
- Give a character that climbs with the `step` option of `slide` a capsule, a box or a convex polygon. One with notches can stop at a step.

## Notice what comes near

`Body2D.area` makes a node a shape that notices bodies and stops none of them. It has `entered`, `exited` and `touching` like a body. An area is placed relative to the node above, so the reach of a guard goes where the guard goes.

```ts
class Reach extends Node.Service<Reach>()("Reach", {
  make: () => Body2D.area({ shape: Shape.circle(4) })
}) {}

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.fn(function*({ x }: { readonly x: number }) {
    yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 2) }), { x, y: 1 })
    const reach = yield* Reach.add("Reach")
    const seen = yield* Node.state(false)
    yield* Node.connect(reach.entered, Effect.fn(function*(other) {
      if (other.node !== (yield* Node.self).node) yield* seen.set(true)
    }))
    return { seen: seen.get }
  })
}) {}
```

## Filtering and queries

Use `Groups.make(membership, filter)` to combine two 16-bit masks. Pass the result as `groups` of a body or an area. Each collider's filter must accept at least one membership bit of its counterpart. A body with `sensor: true` reports overlap without physical response.

A handler can ask what is where. These functions answer as of the last completed physics step. Before the first tick they find nothing. Cast directions are normalized. The optional final filter accepts `groups`, `exclude` (a node, as `Node.self` gives it, or a list of them) and `sensors` (`"include"`, `"exclude"` or `"only"`).

| Function | Result |
| --- | --- |
| `Body2D.raycast(origin, direction, distance, filter?)` | Nearest hit as an Effect `Option` with node reference, distance, point, normal and sensor flag |
| `Body2D.castShape(shape, pose, direction, distance, filter?)` | Nearest hit along a swept shape |
| `Body2D.overlap(shape, pose, filter?)` and `Body2D.point(position, filter?)` | References to the matching nodes, in the order they joined |

```ts
import { Node2D } from "arcadekit"

const toTheWall = Effect.gen(function*() {
  const { x, y } = yield* Node2D.pose
  const me = yield* Node.self
  const hit = yield* Body2D.raycast({ x, y }, { x: 1, y: 0 }, 50, { exclude: me })
  return Option.map(hit, ({ distance }) => distance)
})
```

To skip a whole team, let each member offer its `Node.self` and pass the list. Only the bodies of the listed nodes are left out, so list an area below a member too, or ask with `sensors: "exclude"`. An empty list leaves out nothing, and so does a node that is gone.

```ts
import type { Vec2 } from "arcadekit/math"

class Soldier extends Node.Service<Soldier>()("Soldier", {
  make: Effect.fn(function*({ team, x }: { readonly team: string; readonly x: number }) {
    yield* Body2D.make(Body.kinematic({ shape: Shape.box(1, 2) }), { x, y: 1 })
    return { team, ref: yield* Node.self }
  })
}) {}

const aim = Effect.fn(function*(team: string, from: Vec2.Vec2, way: Vec2.Vec2) {
  const mates = (yield* Node.all(Soldier)).filter(it => it.team === team).map(it => it.ref)
  return yield* Body2D.raycast(from, way, 50, { exclude: mates })
})
```

To go on past a hit, add its node to the list and ask again. This shot goes through up to three bodies.

```ts
const pierce = Effect.fn(function*(from: Vec2.Vec2, way: Vec2.Vec2) {
  const struck = [yield* Node.self]
  while (struck.length <= 3) {
    const hit = yield* Body2D.raycast(from, way, 50, { exclude: struck })
    if (Option.isNone(hit)) break
    struck.push(hit.value.node)
  }
  return struck.slice(1)
})
```

## Hundreds of bodies

A body with a name and a behavior is a node. For a crowd of equal ones, such as marbles, put them in an [ECS world](/guides/ecs/) that runs the solver itself. Describe the physics with `Physics2D.define`, pass the result to `World.define`, and add the world to a node.

```ts
import { World } from "arcadekit/ecs"
import { Physics2D } from "arcadekit/physics/2d"

const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const Marbles = World.define(physics)

class Board extends Node.Service<Board>()("Board", {
  make: Effect.gen(function*() {
    const marbles = yield* World.add("Marbles", Marbles, world => {
      world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(12, 0.5) }), { x: 0, y: -0.25 }))
      for (let i = 0; i < 200; i++) {
        world.spawn(Body.prefab, Body.at(rubber, { x: i % 20 / 2 - 5, y: 2 + Math.floor(i / 20) }))
      }
    })
    const landed = yield* Node.state(0)
    yield* Node.connect(marbles.heard(Physics2D.Contact), ({ phase }) =>
      phase === "begin" ? landed.update(n => n + 1) : Effect.void)
    return { marbles: marbles.view, landed: landed.get }
  })
}) {}
```

To add components and systems of your own, spread the parts of the definition.

```ts
const level = World.define({
  components: [...physics.components, Player],
  resources: physics.resources,
  systems: [Steer, ...physics.systems, DetectLanding]
})
```

- Compose prefabs with `Prefab.make("Skater", { ...Body.parts, player: Player })` where `Player` is a tag. The solver tracks entities with all four parts.
- Set `Body.Velocity` for a dynamic or velocity-controlled kinematic body. Add to `Body.Impulse` for a one-shot linear or angular impulse on a dynamic body. A direct edit to `Body.Pose` teleports the body. Keep player control in `Phase.intent` or `Phase.motion` and leave position integration to the solver.
- The system `Physics2D` in `Phase.physics` synchronizes membership and component changes, consumes impulses once, advances equal substeps, then writes pose and velocity back to the ECS. Replacing `Body.Config` rebuilds the native body. Changes after physics reach the solver on the next tick.
- In `Phase.contacts`, declare `read: { physics: physics.frame }` and inspect `$.resources.physics.contacts`. Each record carries `a`, `b`, `phase`, `sensor` and a zero-based `substep`. Resolve a reference with `world.resolve(a)`. A removed body can be absent by the time its `end` arrives. Records are ordered by substep and entity pair. A persisting pair produces one `stay` per tick. A short overlap can produce both `begin` and `end` in one tick.
- The node hears each record with `heard(Physics2D.Contact)`, immediately after the solver returns. Leave that out to read contacts only from the frame.

`$.resources.physics` inside a system, and `view.resource(physics.frame)` outside of one, have the same queries as methods, with entity references: `raycast`, `castShape`, `overlap` and `point`. The frame also has `manifolds(a, b)`. It returns solid contact normals from `a` towards `b`, solver points and summed normal impulses in the last substep.

## Checkpoints and lifetime

Each tick with bodies leaves an immutable binary snapshot of the solver. Each adapter keeps the 32 worlds it used last, so games and matches that tick in turn each have their own. It restores a world from its snapshot to step a rollback or query an earlier tick. `session.checkpoint()` includes the solver bytes, the bodies and the contacts. Pass it as `resume` to `Session.here` or `Session.run` to continue from it. The game must have the same nodes, settings and solver version. If they differ or the bytes are damaged, `Session.run` fails with `InvalidCheckpoint`. Use only trusted local saves. The checksum detects accidental damage.

Before the first tick, a checkpoint holds only the settings of the physics.

A session uses the solver of the program that opened it. When that program ends, the solver is freed. `session.checkpoint()` still works, but ticks and queries throw. To continue, open the checkpoint in a program that has the layer. Use `pnpm run bench:physics` to time 128 dynamic bodies and verify 300 ticks of replay from a checkpoint. Timings include ECS synchronization, contact processing and snapshot capture. Rendering and explicit JSON encoding are outside the timed loop.

## Write a solver

`Physics2D.Engine` is an Effect service, and `Rapier2D.layer` and `Jolt2D.layer` provide it. Your own layer needs three members.

| Member | What it does |
| --- | --- |
| `version` | Names the solver and its version. It is saved with every game, and one saved by another version is refused. |
| `step(settings, previous, rows, dt)` | Advances the bodies by one tick. It writes poses and velocities to `rows` and returns a snapshot. `previous` is `undefined` on the first tick. |
| `restore(settings, snapshot)` | Loads a snapshot and returns the queries over it. It throws if the snapshot is not valid. `exclude` of a query is one entity reference or a list. |

A snapshot is plain data: the version, the solver's bytes, the link from each body to the solver's own, and the contacts. Never change a snapshot you returned. A rollback steps from it again.

A row of a node with a [time scale](/guides/time-scale/) has a `pace`, which is how many ticks go by for that body in this step. Its `velocity` and `impulse` are already in the time of the match. Multiply its gravity by `pace` squared and its damping by `pace`, keep it awake below 1, and hold it in place at 0.
