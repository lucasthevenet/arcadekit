---
"arcadekit": minor
---

A room can run a game with `secrets: true`. Each page gets only what its players may know, and nothing else of the match leaves the server.

```ts
const room = yield* Room.open(CardGame, { name: "cards" })
// On the page, as for any other game:
const match = yield* Session.add("Match", CardGame, { at: Session.room("cards") })
```

- A packet holds what changed since the last tick, as bytes. It never holds the secret of the match, the real number of a node, what another player presses, or why a node went away.
- Somebody can join halfway, come back, or only watch, and `save` and `resume` of a room work as before.
- A page does not run ahead of such a room yet. What a player does shows once the room has answered.
- A message of a player can name a node that its page knows, and means the same node in the room.
- In a game with secrets, `Avoidance.unit` no longer lets the unit go first that joined first. It is drawn which one does, because a page would learn how old each unit is.
- One connection gets one player by default. Set `players` of `room.admit` for two people at one screen.
- A class says `Known.only` in all of its nodes or in none, and a match that breaks this says so. A page that has never seen a node of a class answers `Unknown` when it is asked for all of them.

A game without secrets works as before. The number of the protocol went up, so pages and rooms need the same version.
