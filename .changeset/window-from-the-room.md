---
"arcadekit": minor
---

A page can join a host whose `maxPrediction` is not 12. The room returns it from `Session.Transport`, next to `signature` and `maxPlayers`:

```ts
join: room => Effect.map(connect(room), connection => ({
  connection, member: "0", signature: "race/1", maxPrediction: 24
}))
```

A larger window helps players whose round trip takes longer than 12 ticks, because their own input then reaches the host in time. The host and the page need the same value. If they differ, the link is `refused` and its `detail` names both.
