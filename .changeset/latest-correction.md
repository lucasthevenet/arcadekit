---
"arcadekit": minor
---

`session.progress()` says how deep the latest rollback went. `corrected` is `{ tick, depth }`: the first tick that ran again, and how many ticks did, up to the newest predicted one. It is `undefined` until the first correction.

```ts
const { corrected } = session.progress()
if (corrected) label.textContent = `Rolled back ${corrected.depth} ticks`
```

`rollbacks` and `mispredicted` are still the totals since the session started.
