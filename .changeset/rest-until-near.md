---
"arcadekit": minor
---

`Node.active(condition)` says when a node and all below it are active. The rest of the time they stand still, as at a time scale of 0, and go on from there. `Spatial2D.within(type, distance)` and `Spatial3D.within` are conditions for it that hold while a member of a class is near.

```ts
yield* Node.active(Spatial2D.within(Hero, 1600)) // in `make` of an enemy
```

The answer is the same on every machine, after a rollback and from a checkpoint. [Rest until a player comes near](https://arcadekit.dev/guides/time-scale/#rest-until-a-player-comes-near) says how to choose the distance.

What stands still also costs less than before, whatever stops it. The library skips its processes and timers without running anything.
