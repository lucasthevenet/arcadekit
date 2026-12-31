---
"arcadekit": minor
"@arcadekit/jolt": minor
---

A match can dig in its land. `Land.change` takes a circle and a height for each corner in it, as `Land.edit` does.

```ts
yield* Node.connect(shell.entered, Effect.fn(function*() {
  const { x, z } = yield* shell.pose.get
  yield* Land.change({ x, z, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
}))
```

- `Land.at` has the new ground at once. Bodies, rays and `slide` meet it from the next tick on, and what lies on it wakes up.
- A rollback brings back the ground of then.
- A save, a recording and the start of a player who joins have only the squares of 32 by 32 cells that changed. The nearest go to a player first, and a page that comes back gets only what changed since.
- In a game with `secrets: true`, `known: Land.near(150)` of `Land.add` hides a crater from whoever is far away.

**Breaking:** a checkpoint has format 10 and a recording has format 15. Those from before are refused. Peers speak wire version 22, so update pages and servers together.

See [the guide](https://arcadekit.dev/guides/land/#dig-during-a-match).
