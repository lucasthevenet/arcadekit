# Entities, movement and physics

## Choose the simulation you need

| Requirement | Start with |
| --- | --- |
| A single range test or a handful of static shapes | Pure math in the scene. `arcadekit/math` provides vectors, matrices, bounds and quaternions. |
| Many similar objects sharing behavior | Components, queries, systems and a world from `arcadekit/ecs` |
| Nearby objects, picking or visibility | `Spatial2D` or `Spatial3D` from `arcadekit/spatial` for overlap, nearest, radius and ray queries |
| Collision response, joints or character movement | A physics world with a scoped solver. Choose the dimension independently of the renderer. |

## Add an ECS world to a scene

Use a world for entities that share data and behavior. Keep match-wide state in the model. Let one field own each object's position and derive presentation from committed snapshots.

1. Declare components with `Component.struct` for packed numeric fields, `Component.tag` for membership and `Component.value` for schema-backed values replaced as a whole. Use `Resource.make` for a value shared by systems in one world.
2. Group the components of a spawnable entity with `Prefab.make`. Declare read and write access with `Query.make`. Include resource access on the system.
3. Use `System.define(name, { phase, query }).make(handler)`. Write only declared writable fields inside a row or chunk callback. Cursors can be reused. Retain values or entity references. For a rule between two kinds of entities, declare `queries: { shots, targets }` and visit `queries.targets` inside `queries.shots`. A second shot then finds the health that the first one left.
4. Pass a `World.define` plan with the components and systems to the contract's `world` field. Only a simulation has one. Spawn initial entities in `init` with `$.world.spawn(prefab, values)`.
5. In later handlers read `$.world` and edit it with `$.write(world => { ... })`, which is part of the transition you return. Read committed data with `h.world` in a renderer view and `story.world(Scene)` in a test. To keep a reference across a restore, save `Entity.ref(id)` and call `resolve(ref)` on the restored world. Handle `Option.none` if the entity has despawned. A reused index belongs to a new generation.

Only the scenes that live in a world can read it. Put what the others need, such as a count, in the model and in `shares`.

The [harbor](./runtime.md) has a busy bay behind the course selector. Every ferry follows the same traffic rule. The player's boat in `Run` still uses a single position and a range check. Traffic is a simulation of its own, so its random numbers cannot change a run.

```ts
// src/harbor/Traffic.ts
import { Scene } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.f32() })
const Speed = Component.struct("Speed", { value: Field.f32() })
const Ferry = Prefab.make("Ferry", { position: Position, speed: Speed })
export const ferries = Query.make({ read: { speed: Speed }, write: { position: Position } })

const Sail = System.define("Sail", { phase: Phase.motion, query: ferries })
  .make(({ rows, dt }) => {
    rows.forEach(({ position, speed }) => {
      position.x = (position.x + speed.value * dt) % 320
    })
  })

export const Traffic = Scene.simulation({
  name: "Traffic",
  world: World.define({ components: [Position, Speed], systems: [Sail] })
})

export const TrafficLogic = Traffic.logic({
  init: $ => {
    for (let i = 0; i < 12; i++) {
      $.world.spawn(Ferry, {
        position: { x: $.random() * 320 },
        speed: { value: 8 + $.random() * 12 }
      })
    }
    return {}
  }
})
```

## Give an entity its own scene

Use a scene for each entity that has rules of its own, such as a player, an enemy or a shot. Use rows and systems for crowds of alike things. Both can share one world.

1. Define the world in a file that imports no scene. The match declares it as `world`, and each entity as `within`.
2. List the components of the entity as `parts` in the contract, such as `Body.parts`. Return their first values from `parts` in the logic.
3. Read `$.parts` and change them with `$.put({ velocity: v => ({ ...v, x: 4 }) })`. What `step` puts moves the entity in the same tick. Keep a value either in a part or in the model.
4. Select one `Scene.child` per player or model entry. For what comes and goes, hold `Scene.many(ShotLogic)` in `children` of the match, call `$.spawn(Shot, props)` anywhere below it, and end it with `$.free()` in the shot. A member has `key: Schema.Int`. Pass `start` for the members a level begins with.
5. Accept `Physics2D.Contact` in the entity to hear its own contacts, with itself as `a`. Reach the other side with `$.tell(b, new Damage({ points: 1 }))`. Whatever accepts `Damage` handles it.
6. Never despawn the entity of a scene from a system or from the match. The scene ends, and its entity goes with it.
7. Test one entity with `Story.scene(ShotLogic, { key: 1, props, stubs: [Story.ground(world)] })`. Read it with `story.parts(Shot, 1)`.

Read [Build a game from entities](https://arcadekit.dev/guides/entities/).

## Order changes within a tick

The phases run in order from `input` through `decisions`, `intent`, `motion`, `physics`, `contacts`, `gameplay`, `cleanup` and `commit`. The scene's [due timers, messages and input](./building-blocks.md) are handled after the `input` systems and before `decisions`. Its `step` runs after `gameplay`. The scenes that live in the world handle the same and run their `step` before `decisions`.

- Order competing writers in one phase explicitly with `System.before`, `System.after` or `System.group`. Field writes are visible at once, to every query of the system and to the next system. Structural commands inside a system require `commands: true` and become visible at phase boundaries. Until then a despawned entity still matches, so despawn it once.
- To change the scene's model from a system, list a message in the system's `sends` and the scene's `accepts`, and call `send(message)`. The scene handles it when the system returns. To announce something to other scenes, list a message in `emits` of both and call `emit(message)`.
- List the controls a system reads in its `actions`. `input` holds their values and `seats` has one entry per member with that member's own. `random.for(key)` draws a stream that starts again each tick.
- For modules that contribute related systems and resources, `Plugin.assemble` from `arcadekit/plugins` composes declarations and Layers.

Read [ECS](https://arcadekit.dev/guides/ecs/) and [Plugins](https://arcadekit.dev/guides/plugins/).

## Load maps and move agents

1. Decode authored map data with `Level` from `arcadekit/level`. Validate simulation data before initialization. Use `Partition` and `Region` for streaming when the whole level cannot stay active.
2. Resolve parent transforms with `Transform2D` or `Transform3D` before building a spatial index. Query stable snapshots. Keep gameplay coordinates independent of screen pixels.
3. Use `Nav.findPath` from `arcadekit/navigation` for an immediate route. For large searches, store the search state and call `Nav.advance` with a fixed budget per tick. Restart an affected search after a map edit. Use `Steering` for movement along a path.
4. Use `Statechart` from `arcadekit/ai` for modes and `Behavior` for message selection. Share definitions, keep one state per actor and step in a stable order.

Read [Levels](https://arcadekit.dev/guides/level/), [Math and spatial queries](https://arcadekit.dev/guides/math/), [Navigation](https://arcadekit.dev/guides/navigation/) and [AI](https://arcadekit.dev/guides/ai/).

## Add a physics solver

| Dimension | Core definitions | Solver layer and its peer |
| --- | --- | --- |
| 2D | `Body`, `Shape`, `Joint`, `Physics2D` from `arcadekit/physics/2d` | `Rapier2D.layer` from `@arcadekit/rapier/2d` with `@dimforge/rapier2d-compat` |
| 3D | `Body`, `Shape`, `Joint`, `Physics3D` from `arcadekit/physics/3d` | `Rapier3D.layer` from `@arcadekit/rapier/3d` with `@dimforge/rapier3d-compat` |

Install `@arcadekit/rapier` at the core version and the solver peer for your dimension. Check its required version in the adapter manifest. Describe the physics with `Physics2D.define` or `Physics3D.define` and pass the result to `World.define`. The definition names no solver, so declare it, the scenes and the views at the top of a module. Provide `Rapier2D.layer` or `Rapier3D.layer` once, where the program runs. The layers take no options. A program without the layer does not compile. Spawn bodies with `Body.prefab` and `Body.at`. Read the resulting frame with `world.resource(physics.frame)`.

Use metres, seconds and radians. `Shape.box` takes full dimensions. Apply controls in intent or motion and let the physics phase integrate bodies. Directly setting `Body.Pose` teleports a body. Read contacts after physics. For one reward per contact use the `begin` phase and account for sensors. A persisting overlap can produce `stay` every tick.

The optional harbor editor previews how far a ferry can approach a pier before contact. The solver loads when the editor runs `preview` and closes with it. The preview uses metres and a top-down view, independent of the race's logical screen coordinates.

```ts
// src/editor/DockPreview.ts
import { Effect } from "effect"
import { Scene } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Physics2D.define({ gravity: { x: 0, y: 0 } })
const pier = Body.fixed({ shape: Shape.box(1, 8) })
const hull = Body.dynamic({ shape: Shape.box(2, 1) })

const Preview = Scene.simulation({ name: "DockPreview", world: World.define(physics) })
const PreviewLogic = Preview.logic({
  init: ({ world }) => {
    world.spawn(Body.prefab, Body.at(pier, { x: 6, y: 0 }))
    world.spawn(Body.prefab, Body.at(hull, { x: 0, y: 0, vx: 3 }))
    return {}
  }
})

export const preview = Effect.gen(function*() {
  const story = yield* Story.simulate(PreviewLogic)
  for (let tick = 1; tick <= 180; tick++) {
    story.tick()
    const frame = story.world(Preview)!.resource(physics.frame)
    if (frame.contacts.some(contact => contact.phase === "begin")) return tick
  }
}).pipe(Effect.provide(Rapier2D.layer))
```

To handle contacts in the scene, list `Physics2D.Contact` or `Physics3D.Contact` in the contract's `accepts` and write a `Contact` handler in `on`. Emit a message of your own for other scenes and policies. Keep the solver alive for queries, restored branches and replay. A checkpoint opens only with the same solver version and settings.

Read [2D physics](https://arcadekit.dev/guides/physics2d/), [3D physics](https://arcadekit.dev/guides/physics3d/) and [Constraints](https://arcadekit.dev/guides/constraints/).
