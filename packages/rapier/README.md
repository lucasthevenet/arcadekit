# @arcadekit/rapier

Run the physics of an Arcadekit game with Rapier. Scenes describe their physics with `Physics2D` or `Physics3D` from the core. This package is the Effect layer that solves it, in a browser, a test or a server.

## Choose a solver

Use matching versions of `arcadekit` and `@arcadekit/rapier` with `effect@^4.2.1`. For a PR snapshot, install both packages from the same commit. A 2D game only needs the 2D peer. Install both peers if you use both dimensions.

| Layer | Import from | Required peer |
| --- | --- | --- |
| `Rapier2D.layer` | `@arcadekit/rapier/2d` | `@dimforge/rapier2d-compat@0.21.0` |
| `Rapier3D.layer` | `@arcadekit/rapier/3d` | `@dimforge/rapier3d-compat@0.21.0` |

## Provide the layer

Put the result of `Physics2D.define` in the `systems` of a scene. Provide `Rapier2D.layer` once, to the program that runs the scene.

```ts
import { Effect } from "effect"
import { Entity, Scene, Session } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

const physics = Physics2D.define({ substeps: 2 })
const Ball = Entity.make("Ball", { has: Body.parts(Body.dynamic({ shape: Shape.circle(0.25) })) })

const Drop = Scene.simulation({ name: "Drop", entities: [Ball], systems: [physics] })
const DropLogic = Drop.logic({
  init: ({ world }) => {
    world.spawn(Ball, { pose: { x: 0, y: 3 } })
  }
})

const run = Effect.gen(function*() {
  const game = yield* Session.run(Session.local(DropLogic))
  yield* game.tick()
  return game.world(Drop)!.size
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier2D.layer)))
```

The scene does not import Rapier, so you can declare it, its logic and its views at the top of a module. A program that opens the scene without the layer does not compile.

The layer takes no options. Gravity, substeps and `lengthUnit` belong to the definition. One layer serves every world of the program, and each world keeps its own settings.

The solver loads when the program starts. Its WASM memory is freed when the program ends. If the solver cannot load, the layer fails with `InitializationError`.

`Rapier3D.layer` does the same for `Physics3D.define`. A program with both dimensions provides both layers.

## Restore saves and recordings

A checkpoint carries the version of the solver that wrote it. A session or a replay refuses a checkpoint from another solver version, or from a scene with other physics settings.

See the [2D physics guide](https://arcadekit.dev/guides/physics2d/) and [3D physics guide](https://arcadekit.dev/guides/physics3d/) for complete scenes.
