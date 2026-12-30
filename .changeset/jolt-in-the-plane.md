---
"arcadekit": minor
"@arcadekit/jolt": minor
---

2D physics runs on [Jolt](https://github.com/jrouwe/JoltPhysics) too. The package `@arcadekit/rapier` is gone, and with it `Rapier2D`.

Bodies, shapes, joints, queries and settings keep their names, so a game changes where the program provides the layer:

```ts
// Was: import { Rapier2D } from "@arcadekit/rapier/2d"
import { Jolt2D } from "@arcadekit/jolt/2d"

await Effect.runPromise(run.pipe(Effect.provide(Jolt2D.layer)))
```

1. Run `pnpm add @arcadekit/jolt` and `pnpm remove @arcadekit/rapier @dimforge/rapier2d-compat`.
2. Replace `Rapier2D.layer` with `Jolt2D.layer`.
3. Play the game. Bodies fall, slide and stack a little differently, so a jump or a tower that was tuned to the centimetre can need new numbers.

**Saves, checkpoints and replays of a 2D game with Rapier do not load.** They hold the memory of the solver, which only that solver reads. `Session.run` fails with `InvalidCheckpoint`.

What gets better:

- Bodies slide over a floor of tiles without catching on the seams.
- Thin planks do not fall through a polygon with notches.
- `slide` climbs a step up to the height it was given, and no further. It keeps its speed on a flat floor.
- The solver saves about a quarter of the bytes in each tick, or less.
- The download is 0.5 MB and not 1.3 MB, and 3D shares it.

What to know:

- A tick with 500 balls takes 3.5 ms and not 1.7 ms. With 500 boxes it takes 2.6 ms and not 2.2 ms.
- A plank of 1 m that is 2 to 6 cm thin and flies at 45 m/s or more can, rarely, pass a floor of tiles.
- Two ropes that cannot both hold throw what hangs on them. Give one of them slack, or use a spring.
