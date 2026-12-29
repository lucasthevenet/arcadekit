---
"arcadekit": minor
---

A path on a grid can be straight lines for a unit with a size. Pass its radius, in cells, as the last argument of `Nav.start`, `Nav.findPath` or `Nav.walkable`. The path then has room for the whole unit, and it can start between two cells, so a unit can ask again on its way.

```ts
const route = Nav.findPath(map, guard.position, Vec2.make(5, 2), { radius: 0.4 })
```

A line never costs more than the cells it replaces. With a unit, `cost` is the length of the path times the cost of the ground under it. Without one, a path lists every cell as before. A mesh takes no unit, because its polygons leave the room. Old saves load.
