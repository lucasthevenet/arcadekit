# @arcadekit/jolt

Run the 3D physics of an Arcadekit game with [Jolt](https://github.com/jrouwe/JoltPhysics) 5.6.0. This package is a prototype and is not published. It solves the same `Body3D` nodes and worlds as `Rapier3D.layer`, so a game changes one line:

```ts
import { Jolt3D } from "@arcadekit/jolt/3d"

await Effect.runPromise(program.pipe(Effect.provide(Jolt3D.layer)))
```

There is no 2D layer. Use `Rapier2D.layer` for that.

## Limits

- **Saves and replays belong to one engine.** A checkpoint or a replay of `Rapier3D.layer` does not load here.
- **Two meshes do not report a contact.** Neither of them can be pushed, so nothing else changes. Rapier reports it when one of them is kinematic.
- **Thin coins can fall through a mesh.** Of 413 cylinders of 2 cm that were dropped on hills, 4 fell through. None of 5 cm did.
- **Small things that hit each other fast need more substeps.** A row of 5 cm dominoes falls about a third slower than with Rapier at 2 substeps. Both reach about the same speed at 8.

## Work on it

`native/build.sh` compiles `native/jolt.cpp` and Jolt, with the fixes in `native/jolt.patch`, to `wasm/jolt.js`. It downloads Jolt once and needs Emscripten 7.0.5.

- `pnpm test:jolt` runs the tests of this package, and those of the Rapier package once more with Jolt.
- `node packages/jolt/bench/limits.ts <jolt|rapier> <falls|steps|walls|tilted|seams|cost>` measures both engines with the same scenes.
- `node packages/jolt/test/fixtures/playground/play-playground.mjs` builds `dist/playground.html`, a yard to try both engines by hand.
