---
"arcadekit": minor
---

`Spatial2D` and `Spatial3D` index any list. Pass the items and a function that gives the box of one, and queries give back the items.

```ts
const index = Spatial2D.grid(boids, boid => Bounds2.point(boid.at), { cellSize: 20 })
const next = index.nearest(boid.at, { maxDistance: 20, where: other => other !== boid })
```

**Breaking:** `Spatial2D.grid(entries, options)` and `Spatial2D.bvh(entries)` take the bounds as a function, `hit.entity` is `hit.item`, and `where` replaces `exclude`. Equal distances come in the order of the list. [Migration](https://arcadekit.dev/guides/migration/#spatial-indexes) lists each old name beside its replacement.
