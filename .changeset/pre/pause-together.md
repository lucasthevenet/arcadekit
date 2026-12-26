---
"arcadekit": minor
---

The players of an online match can pause it together. `frozen` on `Session.add` asks the room for a pause, and the host allows it with `pause`:

```ts
// The page
yield* Session.add("Race", Session.online(TrackGame, { room: "practice", seats: 2 }), { frozen: menuOpen.get })

// The server: each member may use 30 seconds over the whole match
SessionHost.host(session, { match: "practice", signature: "race/1", pause: { seconds: 30 } })
```

Every machine stops at the same tick. Timers, processes, systems and recordings do not notice the pause. `paused` on the link of the match holds the member who paused and the seconds left. The match goes on when that member lets go, leaves or has used up the allowance. A host without `pause` never stops, as before.

A client driven by hand has `client.freeze(frozen)` and `client.paused`, and a host has `host.paused`.
