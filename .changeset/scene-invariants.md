---
"arcadekit": minor
---

`Scene.simulation` and `Scene.local` take `invariants`: named rules over `{ model, props, world }` that hold in every commit, from the one that mounts the scene. A tick that breaks one fails with `Scene.InvariantViolation`, which names the scene, the tick and the rule, and the commit before it stands. A checkpoint that breaks one is refused.

Each commit also holds a changed model and its props to the schemas the scene declared, and fails the tick with `Scene.InvalidState`, which names the scene and the part. What a commit holds is frozen, so a handler cannot write into a tick that already happened.
