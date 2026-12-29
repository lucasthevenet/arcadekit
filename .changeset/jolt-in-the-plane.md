---
"arcadekit": patch
"@arcadekit/jolt": minor
---

Jolt runs 2D physics too. `Jolt2D.layer` from `@arcadekit/jolt/2d` takes the place of `Rapier2D.layer`, and the game stays as it is:

```ts
import { Jolt2D } from "@arcadekit/jolt/2d"

await Effect.runPromise(run.pipe(Effect.provide(Jolt2D.layer)))
```

- Bodies slide over a floor of tiles without catching on the seams.
- Thin planks do not fall through a polygon with notches.
- `slide` climbs a step up to the height it was given, and no further.
- The solver saves about a quarter of the bytes in each tick, or less.

`Rapier2D.layer` stays, and nothing changes for a game that uses it. A save, a checkpoint or a replay opens only with the solver that wrote it.

In 3D, a character that starts on a slope too steep to stand on now slides down it. Before, it could hang there.
