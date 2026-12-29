---
"arcadekit": minor
"@arcadekit/jolt": minor
"@arcadekit/rapier": minor
---

3D physics runs on [Jolt](https://github.com/jrouwe/JoltPhysics), in the new package `@arcadekit/jolt`. `@arcadekit/rapier` is for 2D only: `Rapier3D` and `@arcadekit/rapier/3d` are gone. Games in 2D stay as they are.

Bodies, shapes, joints, queries and settings keep their names, so a game changes where the program provides the layer:

```ts
// Was: import { Rapier3D } from "@arcadekit/rapier/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"

await Effect.runPromise(run.pipe(Effect.provide(Jolt3D.layer)))
```

1. Run `pnpm add @arcadekit/jolt` and `pnpm remove @dimforge/rapier3d-compat`. Jolt has no peer of its own. Remove `@arcadekit/rapier` too if the game has no 2D physics.
2. Replace `Rapier3D.layer` with `Jolt3D.layer`.
3. Play the game. Bodies fall, slide and stack a little differently, so a jump or a tower that was tuned to the centimetre can need new numbers.

**Saves, checkpoints and replays of a 3D game with Rapier do not load.** They hold the memory of the solver, which only that solver reads. `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before.

What gets better:

- Hulls with many corners on a flat side no longer fall through a mesh.
- `slide` stops at a wall of any size, and climbs a step only up to the height it was given.
- A body slides and rolls over the seams of a floor made of boxes or of a compound.
- A joint with a motor stops at its limit.
- A tick saves a mesh once, with its body, and not again in the bytes of the solver.

What to know:

- Two meshes that touch do not report a contact.
- A coin of 2 cm can fall through a mesh. One of 5 cm does not.
- Small bodies that hit each other fast, such as dominoes, need more `substeps` than with Rapier to fall as fast.
