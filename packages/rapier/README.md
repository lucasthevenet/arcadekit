# @arcadekit/rapier

Run the 2D physics of an Arcadekit game with Rapier. Nodes become bodies with `Body2D` from the core. This package is the Effect layer that solves it, in a browser, a test or a server.

## Install it

Use matching versions of `arcadekit` and `@arcadekit/rapier` with `effect@^4.2.1`. For a PR snapshot, install both packages from the same commit. The solver is a peer.

```sh
pnpm add @arcadekit/rapier @dimforge/rapier2d-compat@0.21.0
```

For 3D, use [`@arcadekit/jolt`](https://github.com/lucasthevenet/arcadekit/tree/main/packages/jolt). It has a layer for 2D too. [Choose a solver](https://arcadekit.dev/guides/physics2d/#choose-a-solver) compares them.

## Provide the layer

Make a node a body with `Body2D.make`. Provide `Rapier2D.layer` once, to the program that runs the game.

```ts
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"

class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.gen(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.25) }), { x: 0, y: 3 })
    return { height: Effect.map(body.pose.get, pose => pose.y) }
  })
}) {}

const run = Effect.gen(function*() {
  const session = yield* Session.run(Node.simulation(Ball))
  yield* session.tick()
  return session.read(ball => ball.height)
})

await Effect.runPromise(run.pipe(Effect.provide(Rapier2D.layer), Effect.scoped))
```

For a crowd of bodies in an ECS world, pass `Physics2D.define` to `World.define`. The same layer solves it.

The game does not import Rapier. A program that runs it without the layer does not compile.

The layer takes no options. Gravity and substeps belong to the game. One layer serves every game of the program, and each keeps its own settings.

The solver loads when the program starts. Its WASM memory is freed when the program ends. If the solver cannot load, the layer fails with `InitializationError`.

## Restore saves and recordings

A checkpoint carries the version of the solver that wrote it. A session or a replay refuses a checkpoint from another solver version, or from a game with other physics settings.

See the [2D physics guide](https://arcadekit.dev/guides/physics2d/) for a complete game.
