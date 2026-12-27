---
"@arcadekit/three": minor
---

`Three.lod` can keep a level of detail until the distance is clearly past a threshold. Hand it what is shown now and a margin. A distance that moves between 9.99 and 10.01 then no longer changes the model every time.

```ts
yield* detail.update(from => Three.lod(distance, [[0, near], [10, far]], { from, margin: 0.5 }))
```

A call without the third argument selects as before.
