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
3. Use `System.define(name, { phase, query }).make(handler)`. Write only declared writable fields inside a row or chunk callback. Cursors can be reused. Retain values or entity references.
4. Pass a `World.define` plan with the components and systems to the scene's `world` field. Spawn initial entities in `init` with `world.spawn(prefab, values)`.
5. Read committed data with `state.world.rows(query)` or `h.world` in Canvas. To keep a reference across a restore, save `Entity.ref(id)` and use `restored.world.resolve(ref)`. Handle `Option.none` if the entity has despawned. A reused index belongs to a new generation.

The [campaign](./runtime.md) has a busy harbor behind the course selector. Every ferry follows the same traffic rule. The player's boat in `Run` still uses a single position and a range check.

```ts
// src/harbor/Traffic.ts
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.f32() })
const Speed = Component.struct("Speed", { value: Field.f32() })
export const Ferry = Prefab.make("Ferry", { position: Position, speed: Speed })
export const ferries = Query.make({ read: { speed: Speed }, write: { position: Position } })

const Sail = System.define("Sail", { phase: Phase.motion, query: ferries })
  .make(({ rows, dt }) => {
    rows.forEach(({ position, speed }) => {
      position.x = (position.x + speed.value * dt) % 320
    })
  })

export const Traffic = World.define({ components: [Position, Speed], systems: [Sail] })
```

The harbor scene declares `world: Traffic`. Seed its initial traffic once and draw the committed rows in the harbor panel. The selection logic and the `Departed` event are omitted here.

```ts
// src/harbor/Harbor.ts, inside the scene's logic
init(ctx) {
  const draw = ctx.random.for("ferries")
  for (let i = 0; i < 12; i++) {
    ctx.world.spawn(Ferry, {
      position: { x: draw() * 320 },
      speed: { value: 8 + draw() * 12 }
    })
  }
  return { course: "cove" }
}
```

## Order changes within a tick

The phases run in order from `input` through `decisions`, `intent`, `motion`, `physics`, `contacts`, `gameplay`, `cleanup` and `commit`. The [scene's message decisions](./building-blocks.md) run after the `input` systems and before the `decisions` systems. The scene's `step` runs after the `gameplay` systems.

- Order competing writers in one phase explicitly with `System.before`, `System.after` or `System.group`. Field writes are visible to the next system. Structural commands inside a system require `commands: true` and become visible at phase boundaries.
- Declare system-emitted facts on the system and scene. For a model change, declare a game message on both and call `send` in the system. The scene handles it when the system returns.
- For modules that contribute related systems and resources, `Plugin.assemble` from `arcadekit/plugins` composes declarations and Layers.

Read [ECS](https://arcadekit.dev/guides/ecs/) and [Plugins](https://arcadekit.dev/guides/plugins/).

## Load maps and move agents

1. Decode authored map data with `Level` from `arcadekit/level`. Validate simulation data before initialization. Use `Partition` and `Region` for streaming when the whole level cannot stay active.
2. Resolve parent transforms with `Transform2D` or `Transform3D` before building a spatial index. Query stable snapshots. Keep gameplay coordinates independent of screen pixels.
3. Use `Nav.findPath` from `arcadekit/navigation` for an immediate route. For large searches, store the search state and call `Nav.advance` with a fixed budget per tick. Restart an affected search after a map edit. Use `Steering` for movement along a path.
4. Use `Statechart` from `arcadekit/ai` for modes and `Behavior` for message selection. Share definitions, keep one state per actor and step in a stable order.

Read [Levels](https://arcadekit.dev/guides/level/), [Math and spatial queries](https://arcadekit.dev/guides/math/), [Navigation](https://arcadekit.dev/guides/navigation/) and [AI](https://arcadekit.dev/guides/ai/).

## Add a physics solver

| Dimension | Core definitions | Adapter and solver peer |
| --- | --- | --- |
| 2D | `Body`, `Shape`, `Joint`, `Physics2D` from `arcadekit/physics/2d` | `Rapier2D` from `@arcadekit/rapier/2d` with `@dimforge/rapier2d-compat` |
| 3D | `Body`, `Shape`, `Joint`, `Physics3D` from `arcadekit/physics/3d` | `Rapier3D` from `@arcadekit/rapier/3d` with `@dimforge/rapier3d-compat` |

Install `@arcadekit/rapier` at the core version and the solver peer for your dimension. Check its required version in the adapter manifest. Acquire `Rapier2D.make` or `Rapier3D.make` in an Effect scope around scene construction and the entire run. Include the physics plan in `World.define`. Spawn bodies with `Body.prefab` and `Body.at`. Read the resulting physics frame from `state.world.resource(physics.frame)`.

Use metres, seconds and radians. `Shape.box` takes full dimensions. Apply controls in intent or motion and let the physics phase integrate bodies. Directly setting `Body.Pose` teleports a body. Read contacts after physics. For one reward per contact use the `begin` phase and account for sensors. A persisting overlap can produce `stay` every tick.

The optional harbor editor previews how far a ferry can approach a pier before contact. The editor owns the solver scope. Its preview uses metres and a top-down view, independent of the race's logical screen coordinates.

```ts
// src/editor/DockPreview.ts, inside the editor's scoped Effect
const physics = yield* Rapier2D.make({ gravity: { x: 0, y: 0 } })
const Preview = Scene.define({
  name: "DockPreview", clock: Tick.fixed(60),
  model: Schema.Struct({}), world: World.define(physics)
}).logic({
  init({ world }) {
    const pier = Body.fixed({ shape: Shape.box(1, 8) })
    const hull = Body.dynamic({ shape: Shape.box(2, 1) })
    world.spawn(Body.prefab, Body.at(pier, { x: 6, y: 0 }))
    world.spawn(Body.prefab, Body.at(hull, { x: 0, y: 0, vx: 3 }))
    return {}
  }
})

let state = Preview.initial({})
for (let i = 0; i < 180; i++) {
  state = Preview.step(state).state
  const frame = state.world.resource(physics.frame)
  if (frame.contacts.some(c => c.phase === "begin")) break
}
```

To route contacts through scene handlers, declare `Physics2D.Contact` or `Physics3D.Contact` in scene `messages`. Emit gameplay events explicitly for observers. Keep the solver alive for queries, restored branches and replay. Match the engine version and settings when restoring.

Read [2D physics](https://arcadekit.dev/guides/physics2d/), [3D physics](https://arcadekit.dev/guides/physics3d/) and [Constraints](https://arcadekit.dev/guides/constraints/).
