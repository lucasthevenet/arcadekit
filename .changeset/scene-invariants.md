---
"arcadekit": minor
---

`Scene.simulation` and `Scene.local` take `invariants`: named rules over `{ model, props, world }` that hold in every commit, from the one that mounts the scene. A tick that breaks one fails with `Scene.InvariantViolation`, which names the scene, the tick and the rule, and the commit before it stands. A checkpoint that breaks one is refused.
