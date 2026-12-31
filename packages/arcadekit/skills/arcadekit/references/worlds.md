# Entities, movement and physics

## Choose the simulation you need

| Requirement | Start with |
| --- | --- |
| A single range test or a handful of static shapes | Pure math in the node. `arcadekit/math` provides vectors, matrices, bounds and quaternions. |
| Things that fall, push, hit or notice each other | `Body2D` or `Body3D`, which make a node a body |
| Nearby objects, picking or visibility | `Spatial2D` or `Spatial3D` from `arcadekit/spatial` for overlap, nearest, radius and ray queries over any list, such as `Spatial2D.grid(items, item => box, { cellSize })` |
| The nearest enemy, pickup or player | `Spatial2D.member({ radius })` in `make` of its class, and `Spatial2D.nearest(Enemy, { within })` in a handler of the node that asks. It gives an `Option` of `{ node, part, pose, distance }` as of the last tick. `Spatial3D` has both too |
| Hundreds of equal things with one rule | An ECS world in one node, with `World.add` from `arcadekit/ecs` |

## Make a node a body

| Dimension | Import | Solver layer and its peer |
| --- | --- | --- |
| 2D | `Body`, `Body2D`, `Shape`, `Joint` from `arcadekit/physics/2d` | `Jolt2D.layer` from `@arcadekit/jolt/2d` |
| 3D | `Body`, `Body3D`, `Shape`, `Joint` from `arcadekit/physics/3d` | `Jolt3D.layer` from `@arcadekit/jolt/3d` |

- `yield* Body2D.make(definition, { x, y })` in `make` turns this node into a body. It returns `pose`, a way to push or move it, and the signals `entered` and `exited`, which say what it touches.
- `yield* Body2D.area({ shape }, at)` makes a trigger. It notices bodies, stops none and goes where its parent goes.
- `yield* Body2D.setup({ gravity })` in the root says how the physics works. Without it gravity is 9.81 downwards.
- `Body2D.raycast`, `castShape`, `overlap` and `point` ask questions in a handler.
- `Node.part(other, Health)` finds out what was hit.

Install `@arcadekit/jolt` at the core version. It has no solver peer. The nodes name no solver. Provide one layer per dimension once, where the program runs. The layers take no options. A program without the layer does not compile.

Use metres, seconds and radians. `Shape.box` takes full dimensions. In 2D, `Shape.polygon` takes an outline, which may have notches. In 3D, `Shape.hull` takes 4 to 256 points and fills the notches, and a compound joins hulls and primitives. `Shape.mesh({ vertices, triangles })` is a surface for a fixed or kinematic body only. Make it in `make`, because a checkpoint then has only its name. The triangles of one that a handler makes come along with every checkpoint. A player who joins gets them first, in small packets, so a large one delays that player and nobody else. A message cannot hold a mesh. Push bodies in `Node.process`. The solver moves them after every node has run, and contacts are heard then. A checkpoint opens only with the same solver version and settings.

The optional dock editor previews how long a ferry takes to reach a pier.

```ts
// src/editor/dock-preview.ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"

const pier = Body.fixed({ shape: Shape.box(1, 8) })
const hull = Body.dynamic({ shape: Shape.box(2, 1) })

class Pier extends Node.Service<Pier>()("Pier", {
  make: () => Body2D.make(pier, { x: 6, y: 0 })
}) {}

class Ferry extends Node.Service<Ferry>()("Ferry", {
  make: () => Body2D.make(hull, { x: 0, y: 0, vx: 3 })
}) {}

class Dock extends Node.Service<Dock>()("Dock", {
  make: Effect.gen(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const touched = yield* Node.state(false)
    yield* Pier.add("Pier")
    const ferry = yield* Ferry.add("Ferry")
    yield* Node.connect(ferry.entered, () => touched.set(true))
    return { touched: touched.get }
  })
}) {}

export const preview = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Dock))
  for (let tick = 1; tick <= 180; tick++) {
    story.tick()
    if (story.read(dock => dock.touched)) return tick
  }
}).pipe(Effect.provide(Jolt2D.layer))
```

Read [2D physics](https://arcadekit.dev/guides/physics2d/), [3D physics](https://arcadekit.dev/guides/physics3d/) and [Constraints](https://arcadekit.dev/guides/constraints/).

## Put a crowd in an ECS world

A node costs more than a row of numbers. Around 1,000 nodes that each do something take one or two milliseconds per tick. Use a world for more, or for particles that matter to the rules. The player, the match and the boss stay nodes.

1. Declare components with `Component.struct` for packed numeric fields, `Component.tag` for membership and `Component.value` for schema-backed values replaced as a whole. Use `Resource.make` for a value shared by systems in one world.
2. Group the components of a spawnable entity with `Prefab.make`. Declare read and write access with `Query.make`. Include resource access on the system.
3. Use `System.define(name, { phase, query }).make(handler)`. Write only declared writable fields inside a row or chunk callback. Cursors can be reused. Retain values or entity references. For a rule between two kinds of entities, declare `queries: { shots, targets }` and visit `queries.targets` inside `queries.shots`. A second shot then finds the health that the first one left.
4. Pass components and systems to `World.define`, and the result to `yield* World.add("Bay", Bay, setup)` in `make`. `setup` spawns the first entities.
5. In handlers read `yield* bay.view` and edit with `bay.change(world => { ... })`. To keep a reference across a restore, save `Entity.ref(id)` and call `resolve(ref)` on the restored world. Handle `Option.none` if the entity has despawned.

The harbor has a busy bay behind the course selector. Every ferry follows the same rule. It is a session of its own, so its random numbers cannot change a run.

```ts
// src/harbor/traffic.ts
import { Effect, Random } from "effect"
import { Node } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.f32() })
const Speed = Component.struct("Speed", { value: Field.f32() })
const Ferry = Prefab.make("Ferry", { position: Position, speed: Speed })
const ferries = Query.make({ read: { speed: Speed }, write: { position: Position } })

const Sail = System.define("Sail", { phase: Phase.motion, query: ferries })
  .make(({ rows, dt }) => {
    rows.forEach(({ position, speed }) => {
      position.x = (position.x + speed.value * dt) % 320
    })
  })

const Bay = World.define({ components: [Position, Speed], systems: [Sail] })

export class Traffic extends Node.Service<Traffic>()("Traffic", {
  make: Effect.gen(function*() {
    const places = yield* Effect.replicateEffect(Random.next, 12)
    const speeds = yield* Effect.replicateEffect(Random.next, 12)
    const bay = yield* World.add("Bay", Bay, world => {
      places.forEach((place, i) => {
        world.spawn(Ferry, { position: { x: place * 320 }, speed: { value: 8 + speeds[i]! * 12 } })
      })
    })
    // A view gets data. The world itself has functions, so it stays in here.
    return { ferries: Effect.map(bay.view, bay => bay.rows(ferries)) }
  })
}) {}

export const TrafficGame = Node.simulation(Traffic)
```

The systems run when the world has its turn among the nodes, in the phases `input`, `decisions`, `intent`, `motion`, `physics`, `contacts`, `gameplay`, `cleanup` and `commit`.

- Order competing writers in one phase explicitly with `System.before`, `System.after` or `System.group`. Field writes are visible at once, to every query of the system and to the next system. Structural commands inside a system require `commands: true` and become visible at phase boundaries. Until then a despawned entity still matches, so despawn it once.
- To tell the node something, list a message in the system's `sends` and call `send(message)`. The node connects to `bay.heard(Message)` and hears it before the next system runs. To tell the page as well, pass it on with `Node.connect(bay.heard(Message), Node.announce)` and list it in the `emits` of the game.
- List the controls a system reads in its `actions`. `input` holds their values and `seats` has one entry per member with that member's own. `random.for(key)` draws a stream that starts again each tick.
- Bodies of a crowd belong in the world too. Pass `Physics2D.define` or `Physics3D.define` to `World.define`, and connect to `bay.heard(Physics2D.Contact)`.

Read [ECS](https://arcadekit.dev/guides/ecs/).

## Load maps and move agents

1. Decode authored map data with `Level` from `arcadekit/level`. Validate it before the game starts and pass it as a prop. List its tile layers in `tiles` of `Level.define`, and add its objects with `Level.add` in `make`. When the whole level cannot stay active, describe its sections with `const Land = Level.world("Land", Map, { mine: { bounds, map: Level.asset(...) } })`. Give the section node `Land.props`, add `Land.stream("Sections", Section, { around })` in `make`, list `Land.Wanted` in `emits` and `Land.Arrived` in `accepts`, and pass `Land.load(Game)` in `policies`. A section that comes back starts anew, so hand it what should last with `props`. In a game with `authority: "server"`, `Known.only` in the section node gives each page only the maps around its own player.
2. Resolve parent transforms of entities with `Transform2D` or `Transform3D` from `arcadekit/ecs` before building a spatial index. Keep gameplay coordinates independent of screen pixels.
3. Use `Nav.findPath` from `arcadekit/navigation` for an immediate route. For large searches, keep the search in a `Node.state` and call `Nav.advance` with a fixed budget per tick. For a unit that walks freely on a grid, pass its radius in cells as the last argument, as in `Nav.start(map, position, cell, { radius: 0.4 })`. The path is then straight lines that it has room for, and it starts at any point. Without a radius the path lists every cell. Restart an affected search after a map edit. Use `Steering` for movement along a path. When several nodes move at the same time, declare `const unit = yield* Avoidance.unit({ radius: 0.4 })` in `make` and call `unit.follow(path, { speed, map })` in the node's own process. Move the node by `velocity * delta`, and search again if `lost` is true. A player declares the unit and never calls it.
4. Give an agent `Mode.make` for a few ways to act, and `Behavior.make` from `arcadekit/ai` to choose between many plans. The node goes through the tree on every tick by itself, or less often with `{ turn }`. A wait takes the time of the node either way, so pause a tree with `Node.timeScale`. Its tasks are Effects that use the state of the node and ask the nodes above. A behavior tree does not run in an ECS system.
5. For ground with hills, call `Land.make({ width, depth, height })` from `arcadekit/land`, or load a grey PNG of 16 bits with `Land.image(url, { heights: [black, white] })`. `Land.placeAt(land, x, z)` returns `Ground` with `height`, `normal` and `slope`, or `Hole`, or `Outside`. `Land.edit` returns another land. Make the land outside the game, because it cannot be in props or in a `Node.state` yet. Call `const land = yield* Land.add("Hills", hills, { friction })` in `make` and return `{ land }`. Bodies of `Body3D` stand on it, and `Land.at(x, z)` asks for it in a handler. `make` runs again for whoever joins, so ask in the handler that adds a node and give it the height as a prop. The view calls `Draw3D.Land.add("Hills", { land: valley.land, material })`. To dig a crater during a match, call `Land.change({ x, z, radius }, (now, { distance }) => ...)` in a handler, with `arcadekit/math` in it. In a game with `authority: "server"` everybody learns of every crater, and `Land.here(x, z)` is `false` while a page waits for that part of the land. Raise the ground under a body by less than half of its height, or lift the body too. Tell a `Nav.grid` of the change with `Nav.update` in the same handler. Several lands need the same `cell`, may not overlap, and have equal heights where they touch.

Read [Levels](https://arcadekit.dev/guides/level/), [Land](https://arcadekit.dev/guides/land/), [Math and spatial queries](https://arcadekit.dev/guides/math/), [Navigation](https://arcadekit.dev/guides/navigation/), [Modes](https://arcadekit.dev/guides/modes/) and [Behavior trees](https://arcadekit.dev/guides/ai/).
