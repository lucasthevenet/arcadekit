# Entities, movement and physics

## Choose the simulation you need

| Requirement | Start with |
| --- | --- |
| A single range test or a handful of static shapes | Pure math in the scene. `arcadekit/math` provides vectors, matrices, bounds and quaternions. |
| Objects that act on their own, one or many | `Behavior.make` and `Entity.make` from `arcadekit`, listed in the `entities` of a scene |
| Nearby objects, picking or visibility | `Spatial2D` or `Spatial3D` from `arcadekit/spatial` for overlap, nearest, radius and ray queries |
| Collision response, joints or character movement | A physics world with a scoped solver. Choose the dimension independently of the renderer. |

## Give an entity its behavior

Write the rule of one thing as a behavior and list it where the thing is defined. Keep match-wide state in the model. Let one field own each object's position and derive presentation from committed snapshots.

1. Declare data with `Component.make(name, fields)`. Without fields it is a mark. `Component.value(name, schema)` holds anything else and is replaced as a whole. `Resource.make` is one value for the whole world.
2. Write a rule with `Behavior.make(name, options)`. `state` is its own data. `read`, `write` and `change` name what else it uses, and the names are what `step` and the handlers in `on` get. `write` decides a value. `change` adjusts what another rule wrote and runs after it.
3. Define each kind of entity with `Entity.make(name, { has, can })`. `has` lists every component and behavior. `can` lists what may be attached later. An entity can have a `step` and an `on` of its own for a rule that only it needs. `Spin.with({ rate: 3 })` gives a part other defaults.
4. List the kinds in `entities` of the scene, and rules over collections in `systems`. The compiler refuses a behavior without the component it needs, two unordered writers and a message that nobody handles.
5. Spawn in `init` with `$.world.spawn(Kind, props)`. In later handlers read `$.world` and edit it with `$.write(world => { ... })`, which is part of the transition you return. Read committed data with `h.world` in a renderer view and `story.world(Scene)` in a test. An id is plain data that you can save. `world.has(id)` is false once its entity is gone, even when the slot is used again.

No other scene can read a world. Put what they need, such as a count, in the model and in `shares`. Test one behavior alone with `Story.entity(Kind, props)`.

The [harbor](./runtime.md) has a busy bay behind the course selector. Every ferry follows the same traffic rule. The player's boat in `Run` still uses a single position and a range check. Traffic is a simulation of its own, so its random numbers cannot change a run.

```ts
// src/harbor/Traffic.ts
import { Behavior, Component, Entity, Field, Scene } from "arcadekit"

const Position = Component.make("Position", { x: Field.f32() })
const Sail = Behavior.make("Sail", {
  state: { speed: Field.f32(8) },
  write: { position: Position },
  phase: "motion",
  step: ({ state, position, dt }) => {
    position.x = (position.x + state.speed * dt) % 320
  }
})
export const Ferry = Entity.make("Ferry", {
  has: { position: Position, sail: Sail }
})

export const Traffic = Scene.simulation({ name: "Traffic", entities: [Ferry] })

export const TrafficLogic = Traffic.logic({
  init: ({ world, random }) => {
    for (let i = 0; i < 12; i++) {
      world.spawn(Ferry, {
        position: { x: random() * 320 },
        sail: { speed: 8 + random() * 12 }
      })
    }
  }
})
```

A view draws them with `h.world.rows(Ferry)`.

## React and order

A behavior reacts as a scene does. List messages in `accepts` and handle them in `on`. List controls in `input` and they are the ones of the player that the entity belongs to. Set a timer with `after(key, ticks, message)`.

- `send(entity, message)` tells one entity. `emit(message)` tells the scene, which lists it in `accepts` to handle it or in `emits` to pass it on.
- The [handlers of the scene](./building-blocks.md) run first in a tick, then those of the entities, then the phases `intent`, `motion`, `physics`, `contacts`, `gameplay` and `cleanup`. The `step` of the scene runs last.
- Within a phase, who writes a value runs before who changes it and before who reads it. Name `after` or `before` where that does not decide.
- Field writes are visible at once. An entity that is spawned, and a part that is attached or detached, is seen from the end of the phase. A despawned one is gone from every rule at once.
- Name a behavior or a mark in `without` to put a rule to sleep while an entity has it, such as `without: [Frozen]`.
- Use `System.make(name, { queries, step })` for a rule between many entities, such as bullets against targets.

Read [Entities and behavior](https://arcadekit.dev/guides/ecs/) and [Plugins](https://arcadekit.dev/guides/plugins/).

## Load maps and move agents

1. Decode authored map data with `Level` from `arcadekit/level`. Validate simulation data before initialization. Use `Partition` and `Region` for streaming when the whole level cannot stay active.
2. Resolve parent transforms with `Transform2D` or `Transform3D` before building a spatial index. Query stable snapshots. Keep gameplay coordinates independent of screen pixels.
3. Use `Nav.findPath` from `arcadekit/navigation` for an immediate route. For large searches, store the search state and call `Nav.advance` with a fixed budget per tick. Restart an affected search after a map edit. Use `Steering` for movement along a path.
4. Use `Statechart` from `arcadekit/ai` for modes and `BehaviorTree` for message selection. Share definitions, keep one state per actor and step in a stable order.

Read [Levels](https://arcadekit.dev/guides/level/), [Math and spatial queries](https://arcadekit.dev/guides/math/), [Navigation](https://arcadekit.dev/guides/navigation/) and [AI](https://arcadekit.dev/guides/ai/).

## Add a physics solver

| Dimension | Core definitions | Solver layer and its peer |
| --- | --- | --- |
| 2D | `Body`, `Shape`, `Joint`, `Physics2D` from `arcadekit/physics/2d` | `Rapier2D.layer` from `@arcadekit/rapier/2d` with `@dimforge/rapier2d-compat` |
| 3D | `Body`, `Shape`, `Joint`, `Physics3D` from `arcadekit/physics/3d` | `Rapier3D.layer` from `@arcadekit/rapier/3d` with `@dimforge/rapier3d-compat` |

Install `@arcadekit/rapier` at the core version and the solver peer for your dimension. Check its required version in the adapter manifest. Describe the physics with `Physics2D.define` or `Physics3D.define` and put the result in the `systems` of the scene. The definition names no solver, so declare it, the scenes and the views at the top of a module. Provide `Rapier2D.layer` or `Rapier3D.layer` once, where the program runs. The layers take no options. A program without the layer does not compile. Spread `Body.parts()` into the `has` of an entity and pass `body`, `pose` and `velocity` when you spawn it. Read the resulting frame with `world.resource(physics.frame)`.

Use metres, seconds and radians. `Shape.box` takes full dimensions. Apply controls in intent or motion and let the physics phase integrate bodies. Directly setting `Body.Pose` teleports a body. List `Physics2D.Touch` in the `accepts` of a behavior to hear what its entity touches. For one reward per contact use the `begin` phase and account for sensors. A persisting overlap can produce `stay` every tick.

The optional harbor editor previews how far a ferry can approach a pier before contact. The solver loads when the editor runs `preview` and closes with it. The preview uses metres and a top-down view, independent of the race's logical screen coordinates.

```ts
// src/editor/DockPreview.ts
import { Effect } from "effect"
import { Entity, Scene } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Physics2D.define({ gravity: { x: 0, y: 0 } })
const Pier = Entity.make("Pier", {
  has: Body.parts(Body.fixed({ shape: Shape.box(1, 8) }))
})
const Hull = Entity.make("Hull", {
  has: Body.parts(Body.dynamic({ shape: Shape.box(2, 1) }))
})

const Preview = Scene.simulation({
  name: "DockPreview", entities: [Pier, Hull], systems: [physics]
})
const PreviewLogic = Preview.logic({
  init: ({ world }) => {
    world.spawn(Pier, { pose: { x: 6, y: 0 } })
    world.spawn(Hull, { pose: { x: 0, y: 0 }, velocity: { x: 3 } })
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
