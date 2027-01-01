---
"arcadekit": minor
---

`authority: "server"` in `Node.simulation` lets the server run all of a game, and each page only the part that its players may know. Choose it for many players. It also lets a game hide something, because nothing else of the match leaves the server.

```ts
const CardGame = Node.simulation(Table, { input: [Moves], authority: "server" })
const room = yield* Room.open(CardGame, { name: "cards" })
// On the page, as for any other game:
const match = yield* Session.add("Match", CardGame, { at: Session.room("cards") })
```

- A packet holds what changed since the last tick, as bytes. It never holds the secret of the match, the real number of a node, what another player presses, or why a node went away.
- Somebody can join halfway, come back, or only watch, and `save` and `resume` of a room work as before.
- A message of a player can name a node that its page knows, and means the same node in the room.
- In such a game, `Avoidance.unit` no longer lets the unit go first that joined first. It is drawn which one does, because a page would learn how old each unit is.
- One connection gets one player by default. Set `players` of `room.admit` for two people at one screen.
- A class says `Known.only` in all of its nodes or in none, and a match that breaks this says so. Of a class that a page has never seen it shows none, and a rule that asks for all of them waits for the room.

A game without `authority` works as before. The number of the protocol went up, so pages and rooms need the same version.
