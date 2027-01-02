---
"arcadekit": minor
---

A room confirms the ticks of a match, and each page runs the whole match. A game with something to hide, such as a hand of cards or a fog of war, gives its room `shows`. Each page then gets a view of the match and nothing else of it.

```ts
const TableView = Replica.define({
  name: "Table", version: 1, accepts: [Play],
  shared: Schema.Int,
  owner: Schema.Array(Schema.String)
})
const dealt = TableView.project(CardGame, { shared: …, owner: … })

Room.open(CardGame, { name: "table-1", shows: dealt })
Replica.watch("Table", TableView, { at: Session.room("table-1") })
```

- **`arcadekit/replication` stands on its own.** The rest of the library does not know it, and a game that does not import it loads none of it.
- **`Replica.watch`** takes the view for a room, and the projection also for a match at home, so one screen serves practice and a room.
- **`match.view`** in the branch of a seat is what that player may know, so several people at one machine each see their own part.

**Breaking**

- `Session.replica` is `Replica.watch`, and `messages` of `Replica.define` is `accepts`.
- The packets of a view are protocol 4. A page that is shown a match has to tick at the rate of its room.
- A transport of your own has to keep the order of its packets, lose none, and carry a `Uint8Array` as well as text.
- Peers speak wire version 25, so update pages and servers together.
