---
"arcadekit": minor
---

Units that move at the same time can steer around each other. Declare `Avoidance.unit({ radius })` from `arcadekit/navigation` in `make`. Then ask it for a velocity in each tick, and move the node by that.

```ts
const unit = yield* Avoidance.unit({ radius: 0.4 })
// In a process:
const step = yield* unit.follow(route.path, { speed: 3, map })
```

`follow` goes along a path of `Nav` and says when the unit has arrived or is `lost`. `steer` takes a wanted velocity instead. Units that all ask do not overlap and enter no wall of the map. A node that declares a unit and never asks, such as a player, gives way to nobody, and the others go around it. It works for places in 2D and 3D and for bodies, in every order of the nodes, and through checkpoints and rollbacks.
