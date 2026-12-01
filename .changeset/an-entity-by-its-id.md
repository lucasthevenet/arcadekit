---
"arcadekit": minor
---

A view hands out one of its entities by id. `view.at(entity)` returns what `each` hands out for it, an accessor for each term and then its id, and `undefined` when the view doesn't match the entity: it is despawned, or it lacks a component the query asks for. A system that touches a few entities of many, such as a shot that hits the enemies a spatial index found, reads and writes them with no object made, where `world.get` and `world.set` make one per call and cost about three times as much:

```ts
const hit = (yield * Query.View(Horde)).at(enemy);
if (hit !== undefined) {
  const [, health] = hit;
  health.hp -= 5;
}
```

The accessors are the view's own, as in `each`: the next `at` points the same ones at another entity, and they read and write until the world's entities change, when the system's commands are applied. They are not the accessors of `each`, so `at` inside a loop of the same view leaves the loop where it was. A write is that entity's, so a change query that watches the term visits the entities written and no others. A change query has no entity to point at, and throws.
