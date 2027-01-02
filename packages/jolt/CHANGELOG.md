# @arcadekit/jolt

## 1.0.0-alpha.3

### Minor Changes

- 57fc423: A match can dig in its land. `Land.change` takes a circle and a height for each corner in it, as `Land.edit` does.
  
  ```ts
  yield* Node.connect(shell.entered, Effect.fn(function*() {
    const { x, z } = yield* shell.pose.get
    yield* Land.change({ x, z, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
  }))
  ```
  
  - `Land.at` has the new ground at once. Bodies, rays and `slide` meet it from the next tick on, and what lies on it wakes up.
  - A rollback brings back the ground of then.
  - A save, a recording and the start of a player who joins have only the squares of 32 by 32 cells that changed. The nearest go to a player first, and a page that comes back gets only what changed since.
  
  **Breaking:** a checkpoint has format 10 and a recording has format 15. Those from before are refused. Peers speak wire version 25, so update pages and servers together.
  
  See [the guide](https://arcadekit.dev/guides/land/#dig-during-a-match).
- 53c0b94: Bodies in space stand on [land](https://arcadekit.dev/guides/land/).
  
  **Saves, checkpoints and replays of a game with physics in space from before do not load.** `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before. Physics in the plane is not touched.
  
  If you wrote a solver of your own, `step` gets the `ground` as its last argument, and the snapshot keeps it. `Physics.Ground` says what is in it.
- 38a616d: 3D physics runs on [Jolt](https://github.com/jrouwe/JoltPhysics), in the new package `@arcadekit/jolt`. `Rapier3D` and `@arcadekit/rapier/3d` are gone.
  
  Bodies, shapes, joints, queries and settings keep their names, so a game changes where the program provides the layer:
  
  ```ts
  // Was: import { Rapier3D } from "@arcadekit/rapier/3d"
  import { Jolt3D } from "@arcadekit/jolt/3d"
  
  await Effect.runPromise(run.pipe(Effect.provide(Jolt3D.layer)))
  ```
  
  1. Run `pnpm add @arcadekit/jolt` and `pnpm remove @arcadekit/rapier @dimforge/rapier3d-compat`. Jolt has no peer of its own.
  2. Replace `Rapier3D.layer` with `Jolt3D.layer`.
  3. Play the game. Bodies fall, slide and stack a little differently, so a jump or a tower that was tuned to the centimetre can need new numbers.
  
  **Saves, checkpoints and replays of a 3D game with Rapier do not load.** They hold the memory of the solver, which only that solver reads. `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before.
  
  What gets better:
  
  - Hulls with many corners on a flat side no longer fall through a mesh.
  - `slide` stops at a wall of any size, and climbs a step only up to the height it was given.
  - A body slides and rolls over the seams of a floor made of boxes or of a compound.
  - A joint with a motor stops at its limit.
  - The bytes that the solver saves with each tick have no mesh in them.
  
  What to know:
  
  - Two meshes that touch do not report a contact.
  - A coin of 2 cm can fall through a mesh. One of 5 cm does not.
  - Small bodies that hit each other fast, such as dominoes, need more `substeps` than with Rapier to fall as fast.
- 4954ef1: 2D physics runs on [Jolt](https://github.com/jrouwe/JoltPhysics) too. The package `@arcadekit/rapier` is gone, and with it `Rapier2D`.
  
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
- b23e9aa: A match holds a mesh by its name. The triangles are no longer in the state, the checkpoints and the fingerprints.
  
  | 50 crates on 50,000 triangles | Before | Now |
  | --- | --- | --- |
  | Size of a checkpoint | 2.47 MB | 0.06 MB |
  | Time to save it | 16.9 ms | 1.5 ms |
  | Time of its fingerprint | 40 ms | 2.9 ms |
  
  - `make` gives a mesh again when a save is loaded or a player joins, so nothing of it is saved or sent. A mesh that a handler made comes along once, with a checkpoint or a recording, and to a player who joins.
  - Two meshes with the same numbers have the same name, and the solver keeps one shape for both, also after a load.
  
  **Breaking:**
  
  - `Shape.Mesh` has `kind`, its name, `min` and `max` in place of `vertices` and `triangles`. `Shape.read` returns the numbers as before.
  - A mesh that did not come from `Shape.mesh`, such as one from `JSON.parse`, is refused. Store the numbers of `Shape.read` and call `Shape.mesh` with them.
  - A message that holds a mesh is refused where it is sent. Send a name or a number, and look the mesh up.
  - Checkpoints use format 10, recordings format 15 and peers speak wire version 25. Earlier saves, recordings and clients are refused.

### Patch Changes

- 0376771: Bodies that hit each other while both move fast keep their energy. The solver took the second body for where it was before the tick and not where it was hit, so two balls without friction came out of a hit with a spin, and could lose a sixth of their energy.
  
  Bodies move differently after such hits, so **saves, checkpoints and replays of a 3D game from an earlier build do not load**: `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before.
- 2c6c56c: Physics goes on however many nodes a match has had. The number of a node was also the place of its body in Jolt, and Jolt keeps room for every place up to the last one. So a match took more memory with every node that came and went, and stopped after about a million of them. A body now gets a place of its own.
  
  A save also loads when many of its bodies leave in the very next tick. That failed with "Jolt has no room for a body".
- 4954ef1: Faults of 3D physics are gone.
  
  - A fast body with `ccd` that hits something and bounces off in the same tick now sends its contact. Before, a bullet could hit a wall and nobody heard of it. A hit begins in the tick in which it happens, which can be one tick sooner than before.
  - `castShape` no longer finds a body that the shape passes by. One in a thousand casts did, with a gap of up to 19 cm. `slide` and `ccd` use the same cast.
  - A match that goes on from a checkpoint or after a rollback no longer goes apart from the others when fast bodies with `ccd` hit bodies that spin. It was rare: 1 of about 300 matches made for it.
  - A fast body with `ccd` that spins no longer hangs beside a wall.
  - A character that starts on a slope too steep to stand on slides down it. Before, it could hang there.
  
  Bodies move a little differently, so **saves, checkpoints and replays of a 3D game from an earlier build do not load**: `Session.run` fails with `InvalidCheckpoint`.
- Updated dependencies [2461a85]
- Updated dependencies [023c3d2]
- Updated dependencies [3338cb5]
- Updated dependencies [d5995e6]
- Updated dependencies [f8d0535]
- Updated dependencies [a820fa6]
- Updated dependencies [2f16042]
- Updated dependencies [1f9bc9f]
- Updated dependencies [f911937]
- Updated dependencies [3cc1019]
- Updated dependencies [a962bba]
- Updated dependencies [3b4c7fd]
- Updated dependencies [f911937]
- Updated dependencies [f911937]
- Updated dependencies [bde27ae]
- Updated dependencies [135e0e7]
- Updated dependencies [7c2eb97]
- Updated dependencies [68d1738]
- Updated dependencies [0e39621]
- Updated dependencies [072b4fd]
- Updated dependencies [9a27dc3]
- Updated dependencies [0b131b6]
- Updated dependencies [80edc72]
- Updated dependencies [191a35d]
- Updated dependencies [919330e]
- Updated dependencies [57fc423]
- Updated dependencies [4b82e6f]
- Updated dependencies [850d0cf]
- Updated dependencies [332da2c]
- Updated dependencies [a6c4cc1]
- Updated dependencies [73f6015]
- Updated dependencies [553039a]
- Updated dependencies [dce8685]
- Updated dependencies [9a27dc3]
- Updated dependencies [b53307d]
- Updated dependencies [8b5a9c6]
- Updated dependencies [2e5922c]
- Updated dependencies [e7871d6]
- Updated dependencies [53c0b94]
- Updated dependencies [0e39621]
- Updated dependencies [9a27dc3]
- Updated dependencies [7d78e01]
- Updated dependencies [c3bd0dc]
- Updated dependencies [6ada15c]
- Updated dependencies [1049bef]
- Updated dependencies [a01f86a]
- Updated dependencies [dee1486]
- Updated dependencies [38a616d]
- Updated dependencies [4954ef1]
- Updated dependencies [383fea9]
- Updated dependencies [d36ef16]
- Updated dependencies [75ab8bb]
- Updated dependencies [73f6015]
- Updated dependencies [919330e]
- Updated dependencies [6aea66a]
- Updated dependencies [9ae07ac]
- Updated dependencies [1667e95]
- Updated dependencies [fe83f91]
- Updated dependencies [f996847]
- Updated dependencies [50ff2a7]
- Updated dependencies [8eb9474]
- Updated dependencies [f664d14]
- Updated dependencies [91ba7d9]
- Updated dependencies [3138662]
- Updated dependencies [b23e9aa]
- Updated dependencies [9a27dc3]
- Updated dependencies [8ee1b7f]
- Updated dependencies [af56f2c]
- Updated dependencies [07de725]
- Updated dependencies [f3fd273]
- Updated dependencies [c3bd0dc]
- Updated dependencies [c0536f0]
- Updated dependencies [c3bd0dc]
- Updated dependencies [8fc1bc3]
- Updated dependencies [9a27dc3]
- Updated dependencies [a0c9d61]
- Updated dependencies [9a27dc3]
- Updated dependencies [ba296a3]
- Updated dependencies [f911937]
- Updated dependencies [c1cc2ec]
- Updated dependencies [fe83f91]
- Updated dependencies [e2983c9]
- Updated dependencies [39acdae]
- Updated dependencies [0e39621]
- Updated dependencies [a242b56]
- Updated dependencies [3863f2a]
- Updated dependencies [411e78a]
- Updated dependencies [a09ab48]
- Updated dependencies [e1c2b92]
- Updated dependencies [3cbe0de]
- Updated dependencies [c8f6c6c]
- Updated dependencies [f911937]
- Updated dependencies [f911937]
- Updated dependencies [dd4b80f]
- Updated dependencies [73f6015]
- Updated dependencies [e948c9b]
- Updated dependencies [f911937]
- Updated dependencies [4d3ea62]
- Updated dependencies [9a27dc3]
- Updated dependencies [c8fbcf9]
- Updated dependencies [c3bd0dc]
- Updated dependencies [6ada15c]
- Updated dependencies [c99560e]
- Updated dependencies [f245b2f]
- Updated dependencies [fe83f91]
- Updated dependencies [0e39621]
- Updated dependencies [dbcaa8c]
- Updated dependencies [c9f6824]
- Updated dependencies [4c9be0c]
- Updated dependencies [39acdae]
- Updated dependencies [ef98062]
- Updated dependencies [6ad1d65]
- Updated dependencies [aa3e819]
- Updated dependencies [2461a85]
- Updated dependencies [8cf3ab7]
- Updated dependencies [9ab6c54]
- Updated dependencies [1e1cad9]
- Updated dependencies [c3bd0dc]
- Updated dependencies [21ca9c4]
- Updated dependencies [6640142]
- Updated dependencies [2c6c56c]
- Updated dependencies [75ab8bb]
- Updated dependencies [b14b99a]
- Updated dependencies [7409826]
- Updated dependencies [e948c9b]
- Updated dependencies [6a00b80]
- Updated dependencies [a94e1f6]
  - arcadekit@1.0.0-alpha.3
