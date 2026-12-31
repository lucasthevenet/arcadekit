---
"arcadekit": minor
---

A room of a game with `authority: "server"` has time for many more players. `packets` lets it tell each page less often than every tick:

```ts
const room = Room.open(Zone, { name: "zone", packets: 20 })
```

- The match and the pages run every tick as before, and what a player does shows at once. What others do gets to a page a little later.
- Each page has its turn in another tick. Whoever only watches gets every tick.
- What several players may know alike is worked out and written once for all of them, also without `packets`.
- Such a room runs each tick once. It waits one tick for a frame that is late, where it was six before, so one slow link holds up nobody. A press in a late frame still counts. `confirmationDelay` makes the room wait longer.
- It keeps no fingerprints, because no page can compare one.
