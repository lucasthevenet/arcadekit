---
"arcadekit": minor
---

`SceneProperty` in `arcadekit/testing` is `Property` for the scene kernel. `SceneProperty.check(logic, { props, scenes, invariant, checkpointEvery })` generates what each member holds and submits per tick, holds every commit to the scenes' own `invariants` and to the caller's, compares uninterrupted play with a restored copy, and shrinks a failure to the smallest case. A generated message names a scene and not a path, so a case stays readable and valid while nodes come and go.
