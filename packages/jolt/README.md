# @arcadekit/jolt

Run the physics of an Arcadekit game with [Jolt](https://github.com/jrouwe/JoltPhysics), in 2D and in 3D. Nodes become bodies with `Body2D` or `Body3D` from the core. This package has the Effect layers that solve them, in a browser, a test or a server.

## Install it

Use matching versions of `arcadekit` and `@arcadekit/jolt` with `effect@^4.2.1`. For a PR snapshot, install both packages from the same commit. Jolt is part of the package, so there is no other peer.

```sh
pnpm add @arcadekit/jolt
```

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

A game in 2D uses `Body2D` from `arcadekit/physics/2d` and `Jolt2D.layer` from `@arcadekit/jolt/2d` in the same way. A program with both dimensions provides both layers, and downloads Jolt once.

For a crowd of bodies in an ECS world, pass `Physics2D.define` or `Physics3D.define` to `World.define`. The same layer solves it.

The game does not import Jolt. A program that runs it without the layer does not compile.

The layers take no options. Gravity, substeps and, in 3D, `lengthUnit` belong to the game. One layer serves every game of the program, and each keeps its own settings.

The solver loads when the program starts. It needs WebAssembly with SIMD, which every current browser and Node have. If it cannot load, the layer fails with `InitializationError`.

## Restore saves and recordings

A checkpoint carries the version of the solver that wrote it. A session or a replay refuses a checkpoint from another solver or solver version, or from a game with other physics settings.

## Limits

In both:

- **Corners are a little round for a cast.** `castShape`, `slide` and `ccd` go past a corner that they would clip by up to 1.3 cm.

In 3D:

- **Two meshes do not report a contact.** Neither of them can be pushed, so nothing else changes.
- **A thin coin can fall through a mesh.** Of 413 cylinders of 2 cm that were dropped on hills, 4 fell through. None of 5 cm did.
- **Small things that hit each other fast need more substeps.** A row of 5 cm dominoes falls faster with each substep, up to about 8.

In 2D:

- **A box sinks under a much heavier one.** It sinks 1.2 cm under a box of its size that weighs 100 times as much, and 12 cm under one that weighs 1,000 times as much.
- **A long chain with a heavy end needs more substeps.** A chain of 20 links with a last one that weighs 200 times as much stretches by 42 cm with 1 substep, and by 2.4 cm with 4.
- **A long thin plank that is very fast can pass a floor of tiles.** Of 7,000 shots at 60 m/s with seven shapes, 8 got through, all of them planks of 1 m and 2 to 6 cm.
- **Sticks can fall through thin tiles.** Of 7,200 bodies thrown at 8 to 25 m/s on tiles 10 cm thick, 27 fell through, most of them planks of 1 m. They all had `ccd`. None fell through tiles of 25 cm.
- **Two ropes that cannot both hold throw what hangs on them.** A crate on two ropes whose other ends move apart reached 154 m/s. Give one of them slack, or use a spring.
- **Joints between very light and very heavy bodies can blow up.** It happened in a few random scenes with weights up to 10,000 times apart. Keep the bodies of a joint closer in weight.
- **A kinematic body can press a small thing through the floor.** It has to crush it against a wall. On an open floor it does not happen.

See the guides to [2D physics](https://arcadekit.dev/guides/physics2d/) and [3D physics](https://arcadekit.dev/guides/physics3d/) for a complete game.

## Work on it

`native/build.sh` compiles `native/jolt.cpp`, `native/flat.h` for the plane and Jolt 5.6.0, with the fixes in `native/jolt.patch`, to `wasm/jolt.js`. It downloads Jolt once and needs Emscripten 7.0.5. [`wasm/LICENSE`](wasm/LICENSE) is the licence of Jolt.

- `node packages/jolt/bench/limits.ts <falls|steps|walls|tilted|seams|cost>` measures the solver in 3D with the scenes that were hard for others. `limits2d.ts <piles|cost>` does it in 2D.
- `node packages/jolt/bench/meshes.ts` measures what the triangles of a mesh cost a game, for the table in the guide.
- `node packages/jolt/test/fixtures/playground/play-playground.mjs` builds `dist/playground.html`, a yard to try it by hand.
