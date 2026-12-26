---
"arcadekit": minor
---

The players of an online match can pause it together. `frozen` on `Session.add` asks the room for a pause, and the room allows it with `pause`:

```ts
// The page
yield* Session.add("Race", TrackGame, { at: Session.room("practice"), frozen: menuOpen.get })

// The server: each player may use 30 seconds over the whole match
Room.open(TrackGame, { name: "practice", pause: { seconds: 30 } })
```

Every machine stops at the same tick. Timers, processes, systems and recordings do not notice the pause. `paused` on the link of the match holds the player who paused and the seconds left. The match goes on when that player lets go, leaves or has used up the allowance. A room without `pause` never stops.
