---
"arcadekit": minor
---

A page can show how the network is doing. `match.progress` says how far this machine predicts ahead of the room, how often it was corrected and how deep the latest correction went. `corrected` is `{ tick, depth }`: the first tick that ran again, and how many ticks did, up to the newest predicted one. It is `undefined` until the first correction.

```ts
const { corrected } = Option.getOrThrow(yield* match.progress)
const label = corrected ? `Rolled back ${corrected.depth} ticks` : ""
```

`rollbacks` and `mispredicted` are the totals since the page joined.
