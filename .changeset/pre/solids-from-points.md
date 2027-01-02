---
"arcadekit": minor
---

A 3D body can be any convex solid. `Shape.hull` takes 4 to 256 points, such as the corners of a rock, a wedge or a wing. Bodies, areas, `slide` and the queries take a hull, and a compound takes hulls as parts.

```ts
const rock = Body.dynamic({ shape: Shape.hull(corners), density: 2.5 })
```

A hull must be at least 1/100 as thick as it is long.

`Shape.Shape` of `arcadekit/physics/3d` has a new kind, `"hull"`. A `switch` over every kind, such as in a solver or a view of your own, needs a case for it.
