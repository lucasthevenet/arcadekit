---
"arcadekit": minor
"@arcadekit/jolt": minor
---

A match holds a mesh by its name. The triangles are no longer in the state, the checkpoints and the fingerprints.

| 50 crates on 50,000 triangles | Before | Now |
| --- | --- | --- |
| Size of a checkpoint | 2.47 MB | 0.06 MB |
| Time to save it | 16.9 ms | 1.5 ms |
| Time of its fingerprint | 40 ms | 2.9 ms |

- `make` gives a mesh again when a save is loaded or a player joins, so nothing of it is saved or sent. A mesh that a handler made comes along once, with a checkpoint or a recording, and to a player who joins.
- A game with `authority: "server"` tells each page a mesh once, and only when its player may know it.
- Two meshes with the same numbers have the same name, and the solver keeps one shape for both, also after a load.

**Breaking:**

- `Shape.Mesh` has `kind`, its name, `min` and `max` in place of `vertices` and `triangles`. `Shape.read` returns the numbers as before.
- A mesh that did not come from `Shape.mesh`, such as one from `JSON.parse`, is refused. Store the numbers of `Shape.read` and call `Shape.mesh` with them.
- A message that holds a mesh is refused where it is sent. Send a name or a number, and look the mesh up.
- Checkpoints use format 10, recordings format 15 and peers speak wire version 22. Earlier saves, recordings and clients are refused.
