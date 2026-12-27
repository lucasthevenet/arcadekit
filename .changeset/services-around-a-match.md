---
"arcadekit": patch
---

A match gets the services that are around `Session.add` and `Session.watch`. Such a page compiled before, but a match at home failed with `Service not found`, or took the service of the program in place of the nearer one.

```ts
const match = yield* Effect.provideService(Session.add("Match", Game), Physics2D.Engine, engine)
```

A match in a room follows the same rule now. Its game no longer has the nodes and the seat of the page in reach.
