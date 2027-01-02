---
"arcadekit": minor
---

A 3D level can be a mesh. `Shape.mesh` takes the vertices and triangles of a surface, such as a cave, a race track or hills. Bodies slide over its edges without a bump, and `slide` walks over it.

```ts
const cave = Body.fixed({ shape: Shape.mesh({ vertices: position.array, triangles: index.array }) })
```

A mesh has no inside, so only fixed and kinematic bodies take one. The types refuse a mesh for a dynamic body, a sensor, an area, a part of a compound and a query. `Shape.read` gives its numbers back.

A checkpoint holds the name of a mesh and none of the triangles that `make` gives again. The guide has the numbers.

- `Shape.Shape` of `arcadekit/physics/3d` has a new kind, `"mesh"`. A `switch` over every kind, such as in a solver or a view of your own, needs a case for it.
- `Shape.Solid` is every shape but a mesh. Write it where your code takes a shape for a dynamic body, an area or a query.
- `Body.Definition` of 3D is now a union: `Body.Solid`, and `Body.Surface` for what may be a mesh. An interface cannot extend it, so extend `Body.Solid`. An update that makes any definition dynamic or a sensor, such as `{ ...now, sensor: true }`, has to name its shape too. `Body.schema` has no `fields` any more.
- A 3D body that is written by hand and is wrong, such as a sphere with a radius of -1, now ends its game when it is made. Before, only a player who joined was refused.
