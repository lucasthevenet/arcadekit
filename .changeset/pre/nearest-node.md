---
"arcadekit": minor
---

A node finds the nearest one of a class without physics. Call `Spatial2D.member` in the class that is looked for, and `Spatial2D.nearest` in the node that looks.

```ts
yield* Spatial2D.member({ radius: 8 }) // in `make` of an enemy
const target = yield* Spatial2D.nearest(Enemy, { within: 150 }) // in a handler of a turret
```

The answer is an `Option` with the `node`, its `part`, its `pose` and the `distance` to its edge, as of the last tick. It is the same whichever node moves first, after a rollback and from a checkpoint. `Spatial3D` has both functions for nodes in space.
