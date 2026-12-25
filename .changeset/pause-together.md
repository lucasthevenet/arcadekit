---
"arcadekit": minor
---

The players of an online match can pause it together. `frozen` on `Session.online` and `Session.replica` asks the room for a pause, and the host allows it with `pause`:

```ts
// The page
Session.online(TrackLogic, { room: "practice", seats: 2, frozen: model.menuOpen })

// The server: each member may use 30 seconds over the whole match
SessionHost.host(child, { match: "practice", signature: "race/1", pause: { seconds: 30 } })
```

Every machine stops at the same tick. Timers, `$.tick`, systems and recordings do not notice the pause. `h.links.<name>.paused` holds the member who paused and the seconds left. The match goes on when that member lets go, leaves or has used up the allowance. A host without `pause` never stops, as before.

A client driven by hand has `client.freeze(frozen)` and `client.paused`, and a host has `host.paused`.

Peers now speak wire version 10, so update the server and every client together. A match cannot continue across the update.
