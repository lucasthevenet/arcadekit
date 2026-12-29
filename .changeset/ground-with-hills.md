---
"arcadekit": minor
"@arcadekit/jolt": minor
---

3D bodies can stand on ground with hills. `Shape.heightfield` makes it from a height for each corner of a grid:

```ts
const hills = Shape.heightfield({
  cell: 1, columns: 200, rows: 120, height: (x, z) => 6 * Noise.simplex(7, { size: 60 }, x, z)
})
yield* Body3D.make(Body.fixed({ shape: hills }), Vec3.zero)
```

- It takes about 2.7 bytes for a triangle in a checkpoint, where `Shape.mesh` takes 49. So a player can join with 440 by 440 cells, and with a mesh of them only up to 103 by 103.
- `Shape.groundAt(hills, { x, z })` gives the height and the normal at a place, also in `make`, before the first tick.
- `Shape.sculpt(hills, change)` gives the ground with other heights, for a crater or a road.
- `height` returns `null` for a hole.
- `Shape.read` also gives the triangles of a heightfield, to draw it.

`Shape.Shape` has one more kind, `"heightfield"`, so a `switch` over every shape needs a case for it.

The collision overlay of the inspector now also shows the parts of a compound in 3D. It showed nothing for one before.
