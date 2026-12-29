---
"arcadekit": minor
"@arcadekit/rapier": minor
---

A physics query can leave out several bodies. `exclude` takes one reference, as before, or a list of them. A ray can skip a whole team, or go on past its first hit.

```ts
const mates = (yield* Node.all(Soldier)).filter(it => it.team === team).map(it => it.ref)
const enemy = yield* Body2D.raycast(from, way, 50, { exclude: mates })
```

This works for `raycast`, `castShape`, `overlap` and `point`, for `body.slide`, and for the same queries and `moveCharacter` of an ECS world. An empty list leaves out nothing, and so does a reference to something that is gone. A solver of your own now gets either form in `exclude`.
