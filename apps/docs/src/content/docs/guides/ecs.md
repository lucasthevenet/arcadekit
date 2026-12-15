---
title: "Add an entity component system"
topics: [ecs]
---

Keep scene-wide rules such as the score in the model. Give each moving entity its own components. The [courier example](../../../../../../examples/couriers.ts) combines both approaches. Accepting a dispatch spawns a parcel, a motion system moves it and a delivery system emits a fact that updates the score.

```ts
import { Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.i32(), y: Field.i32() })
const Velocity = Component.struct("Velocity", { x: Field.i32(), y: Field.i32() })
const Frozen = Component.tag("Frozen")
const Courier = Prefab.make("Courier", { position: Position, velocity: Velocity })

const Movers = Query.make({
  read: { v: Velocity },
  write: { p: Position },
  without: [Frozen]
})

const Drift = System.define("Drift", {
  phase: Phase.motion, query: Movers
}).make(({ rows }) => {
  rows.forEach(({ p, v }) => {
    p.x += v.x
    p.y += v.y
  })
})

const Course = World.define({
  components: [Position, Velocity, Frozen],
  systems: [Drift]
})

const Demo = Scene.define({
  name: "Demo", clock: Tick.fixed(60), world: Course, model: Schema.Struct({})
}).logic({
  init({ world }) {
    world.spawn(Courier, {
      position: { x: 32, y: 18 }, velocity: { x: 1, y: 0 }
    })
    return {}
  }
})

const start = Demo.initial({})
const next = Demo.step(start).state
console.log(next.world.rows(Movers)[0]?.p.x) // 33
console.log(start.world.rows(Movers)[0]?.p.x) // 32
```

`World.define` compiles a reusable plan. Each scene instance gets fresh storage. For isolated edits, `Course.initial(build)` and `Course.commands(previous, edit)` produce immutable snapshots without advancing the clock.

## Choosing data and access

| Declaration | Use |
| --- | --- |
| `Component.struct` | Packed numeric fields. Choose signed or unsigned 8, 16 or 32-bit integers, or 32 or 64-bit floats. |
| `Component.tag` | Membership. Filter with `with` and `without`. A prefab attaches its tags automatically. |
| `Component.value("Cargo", schema)` | Sparse schema-backed data. Replace the entire value when writing. |
| `Resource.make("FinishLine", Schema.Int, () => 12)` | One value per world. Register it in `resources` and declare system access with `read` or `write`. |
| `Relation.one`, `Relation.many`, `Relation.parent` | One outgoing target, any number of targets, or a cycle-checked child-to-parent link. Register links in `relations` on the world and each system that uses them. |

Use `world.relate(child, Parent, owner)` and `world.unrelate(child, Parent, owner)` to edit links. Read either direction with `targets` or `sources`. When a target disappears, `onDelete` defaults to `"detach"`. Choose `"cascade"` to delete the sources too, or `"restrict"` to block deletion while surviving sources reference the target.

## How a tick runs

The phases are `input`, `decisions`, `intent`, `motion`, `physics`, `contacts`, `gameplay`, `cleanup` and `commit`. The scene processes actions before the decisions systems and calls `step` after the gameplay systems. A system can declare `input` and `events`. Its emitted facts run through the scene's `evolve` handlers in order when the system returns. They can also drive routes and Effect policies.

- Inspect the compiled order with `Course.plan`. Registration order breaks ties. Order same-phase writers to the same component or resource explicitly with `System.before`, `System.after` or `System.group(A, B, C)`. Missing dependencies, cycles and ambiguous writes fail at definition time. Use `.pipe(System.every(3), System.when(({ tick }) => tick <= 60))` to limit a system's runs.
- Numeric row writes and value replacements are visible to the next system. Structural commands such as `spawn`, `attach`, `detach`, `despawn` and link edits become visible at the end of the phase. A spawn reserves its handle immediately. Set `commands: true` to enable these operations inside a system.
- `init`, `step` and the third argument of `evolve` expose a world writer. Decisions and invariants receive a read-only view. If a handler throws or an invariant fails, the prior snapshot remains valid.

## Reading and replaying a world

Read a snapshot through `state.world` or `frame.world` in Canvas. `get(id, Position)` returns an Effect `Option`. `rows(Movers)` returns immutable rows in entity index order. Use `count(Movers)` for a count alone. Each reader can call `World.diff(previous, current, Movers)` with two world snapshots to get added, changed and removed rows. Removed rows carry their previous values.

Scene checkpoints include the world layout, components, resources, links and slot reuse order. A live handle belongs to its own world. To keep a reference across a restore, save `Entity.ref(id)` and call `restored.world.resolve(ref)`. A recycled slot has a new generation, so a stale reference resolves to `Option.none`. Bump the world version when changing the meaning of saved component data.

## Hot loops

Keep system callbacks synchronous. `rows.forEach` reuses a cursor and checks each numeric write. For packed queries, the body of `Drift` can also use `rows.chunks`.

```ts
rows.chunks(({ p, v, length }) => {
  for (let i = 0; i < length; i++) {
    p.x[i] = p.x[i]! + v.x[i]!
    p.y[i] = p.y[i]! + v.y[i]!
  }
})
```

Keep rows and chunks inside their callbacks. Chunks use temporary typed arrays and copy back only writable columns. Integer assignments follow native typed-array overflow rules. Run `pnpm run bench:ecs` to compare both paths at 10,000 and 100,000 movers. It times whole simulation ticks and verifies the final coordinates. Rendering and checkpoint encoding are excluded.
