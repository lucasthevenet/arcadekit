# @arcadekit/jolt

Run the 3D physics of an Arcadekit game with [Jolt](https://github.com/jrouwe/JoltPhysics). Nodes become bodies with `Body3D` from the core. This package is the Effect layer that solves it, in a browser, a test or a server.

## Install it

Use matching versions of `arcadekit` and `@arcadekit/jolt` with `effect@^4.2.1`. For a PR snapshot, install both packages from the same commit. Jolt is part of the package, so there is no other peer.

```sh
pnpm add @arcadekit/jolt
```

For 2D, use [`@arcadekit/rapier`](https://github.com/lucasthevenet/arcadekit/tree/main/packages/rapier). A program with both dimensions provides both layers.

## Provide the layer

Make a node a body with `Body3D.make`. Provide `Jolt3D.layer` once, to the program that runs the game.

```ts
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"

class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.gen(function*() {
    yield* Body3D.setup({ gravity: { x: 0, y: -9.81, z: 0 }, substeps: 2 })
    const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.25) }), { x: 0, y: 3, z: 0 })
    return { height: Effect.map(body.pose.get, pose => pose.y) }
  })
}) {}

const run = Effect.gen(function*() {
  const session = yield* Session.run(Node.simulation(Ball))
  yield* session.tick()
  return session.read(ball => ball.height)
})

await Effect.runPromise(run.pipe(Effect.provide(Jolt3D.layer), Effect.scoped))
```

For a crowd of bodies in an ECS world, pass `Physics3D.define` to `World.define`. The same layer solves it.

The game does not import Jolt. A program that runs it without the layer does not compile.

The layer takes no options. Gravity, substeps and `lengthUnit` belong to the game. One layer serves every game of the program, and each keeps its own settings.

The solver loads when the program starts. It needs WebAssembly with SIMD, which every current browser and Node have. If it cannot load, the layer fails with `InitializationError`.

## Restore saves and recordings

A checkpoint carries the version of the solver that wrote it. A session or a replay refuses a checkpoint from another solver or solver version, or from a game with other physics settings.

## Limits

- **Two meshes or heightfields do not report a contact.** Neither of them can be pushed, so nothing else changes.
- **A thin coin can fall through a mesh.** Of 413 cylinders of 2 cm that were dropped on hills, 4 fell through. None of 5 cm did.
- **Small things that hit each other fast need more substeps.** A row of 5 cm dominoes falls faster with each substep, up to about 8.

See the [3D physics guide](https://arcadekit.dev/guides/physics3d/) for a complete game.

## Work on it

`native/build.sh` compiles `native/jolt.cpp` and Jolt 5.6.0, with the fixes in `native/jolt.patch`, to `wasm/jolt.js`. It downloads Jolt once and needs Emscripten 7.0.5. [`wasm/LICENSE`](wasm/LICENSE) is the licence of Jolt.

- `node packages/jolt/bench/limits.ts <falls|steps|walls|tilted|seams|cost>` measures the solver with the scenes that were hard for others.
- `node packages/jolt/test/fixtures/playground/play-playground.mjs` builds `dist/playground.html`, a yard to try it by hand.
