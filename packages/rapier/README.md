# @arcadekit/rapier

Run a 2D or 3D physics simulation in an Arcadekit scene. A scoped Effect layer owns the Rapier world and event queue in the browser or on a headless host.

## Choose a solver

Use matching versions of `arcadekit` and `@arcadekit/rapier` with `effect@^4.2.1`. For a PR snapshot, install both packages from the same commit. A 2D game only needs the 2D peer. Install both peers if you use both dimensions.

| Engine | Import from | Required peer |
| --- | --- | --- |
| `Rapier2D` | `@arcadekit/rapier/2d` | `@dimforge/rapier2d-compat@0.21.0` |
| `Rapier3D` | `@arcadekit/rapier/3d` | `@dimforge/rapier3d-compat@0.21.0` |

## Provide the engine

Keep scene definitions in terms of the core physics service. Provide the layer around both scene construction and play so the solver stays live while the game uses it.

```ts
import { Effect } from "effect"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const run = Effect.gen(function*() {
  const engine = yield* Physics2D.Engine
  const world = World.define(engine)
  const ball = Body.dynamic({ shape: Shape.circle(0.25) })
  const state = world.initial(w => {
    w.spawn(Body.prefab, Body.at(ball, { x: 0, y: 3 }))
  })
  return state.size
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier2D.layer({ substeps: 2 }))))
```

Use `Rapier2D.make` or `Rapier3D.make` inside `Effect.scoped` for direct acquisition. The selected solver loads on acquisition. Keep the solver version and settings consistent when restoring checkpoints or replaying recordings.

See the [2D physics guide](https://arcadekit.dev/guides/physics2d/) and [3D physics guide](https://arcadekit.dev/guides/physics3d/) for complete scenes.
