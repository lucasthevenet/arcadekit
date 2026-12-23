# @arcadekit/rapier

Run a 2D or 3D physics simulation in an Arcadekit scene. A scoped Effect layer owns the Rapier world and event queue in the browser or on a headless host.

## Choose a solver

Use matching versions of `arcadekit` and `@arcadekit/rapier` with `effect@^4.2.1`. For a PR snapshot, install both packages from the same commit. A 2D game only needs the 2D peer. Install both peers if you use both dimensions.

| Engine | Import from | Required peer |
| --- | --- | --- |
| `Rapier2D` | `@arcadekit/rapier/2d` | `@dimforge/rapier2d-compat@0.21.0` |
| `Rapier3D` | `@arcadekit/rapier/3d` | `@dimforge/rapier3d-compat@0.21.0` |

## Define the physics

`Rapier2D.define` describes the physics without loading the solver. Pass the definition to `World.define`, and provide its `layer` to the program that runs the scene.

```ts
import { Effect } from "effect"
import { Scene, Session } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Rapier2D.define({ substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(0.25) })

const Drop = Scene.simulation({ name: "Drop", world: World.define(physics) })
const DropLogic = Drop.logic({
  init: ({ world }) => {
    world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 3 }))
    return {}
  }
})

const run = Effect.gen(function*() {
  const game = Session.run(Session.local(DropLogic))
  yield* game.tick()
  return game.world(Drop)!.size
})

await Effect.runPromise(run.pipe(Effect.provide(physics.layer)))
```

You can declare the definition, scenes, logic and views anywhere, including at the top of a module. `Session.run` and `Browser.run` must happen under the layer. A scene that starts, steps or queries its physics without the layer throws.

The layer loads the solver when the program starts, and frees the native world and event queue when the program ends. Programs that share a definition share its solver, which runs until the last of them ends. `Rapier3D.define` works the same way.

Keep the solver version and settings consistent when restoring checkpoints or replaying recordings.

See the [2D physics guide](https://arcadekit.dev/guides/physics2d/) and [3D physics guide](https://arcadekit.dev/guides/physics3d/) for complete scenes.

## Keep a scene independent of the solver

A scene that must not import Rapier can take its physics from the `Physics2D.Engine` service. Build that scene inside the program, and provide the service with `Rapier2D.layer(options)`. `Rapier2D.make(options)` returns the value of that service and runs its solver in the current scope. Each run of either one starts its own solver.
