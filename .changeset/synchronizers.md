---
"arcadekit": minor
---

A room shows each player what its synchronizers say. A synchronizer is a small node that says some data of a match. A node of the game adds one as its child and says who may see it, and a node of the page follows it and decides what the player sees.

```ts
// Both ends: all that can ever be sent
class HandSync extends Replica.Sync<HandSync>()("HandSync", { count: Schema.Int }) {}
class CardsSync extends Replica.Sync<CardsSync>()("CardsSync", { cards: Schema.Array(Schema.Int) }) {}
const TableView = Replica.define({ name: "Table", version: 2, nodes: [HandSync, CardsSync] })

// In the room
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([7, 2])
    yield* HandSync.add("Sync", { count: Effect.map(cards.get, all => all.length) })
    yield* CardsSync.add("Cards", { cards: cards.get }, { visibleTo: "owner" })
  })
}) {}
const room = yield* Room.open(TableGame, { name: "harbor", shows: TableView })

// On the page
const table = yield* Replica.watch("Table", TableView, { at: Session.room("harbor") })
yield* Node.follow(HandSync, HandSight, { in: table })
```

- **`Replica.Sync<Self>()(id, fields)`** defines a synchronizer, with a schema for each field. `add` takes an Effect or a plain value for each of them.
- **`visibleTo`** says who is shown it: everybody, `"owner"` for the player in whose branch it is, or a function that is asked for each viewer and tick.
- **The first listed synchronizer of a node stands for the node.** Whoever is not shown it is shown nothing else of the node, and nothing below it.
- **`every`** has one synchronizer looked at for news only once per so many ticks.
- **`Replica.perViewer(ask)`** works something out once for each viewer and tick, such as what is near them.
- **`Node.follow`, `Seat.follow` and `Node.between`** work in a match of `Replica.watch` as in any other, so the same follower does for a match that the page runs. In the branch of a seat they have what the player there knows.
- **`Replica.publisher`** is the other end of `Replica.receiver` for custom transports.
- A viewer has numbers of their own for what they are shown. What comes back into sight has a new one.
- The viewers of a room share the work of reading and encoding a tick.

What changed for a game that uses `arcadekit/replication`:

- `shared`, `owner` and `entity` of `Replica.define` are `nodes`, a list of synchronizers.
- There are no projections. Each node of the game adds synchronizers for what it has to show, and `interest` is their `visibleTo`. `Room.open` takes the definition as `shows`.
- `every`, `keyframeEvery`, `history`, `maxNodes` and `maxPacketBytes` are options of `Replica.define`. `maxNodes` was `maxEntities`.
- `Replica.watch` takes the definition, and the `game` beside it for a match at home.
- `view`, `views` and `model` of a watched match are gone. Follow the synchronizers, or read `match.all(HandSync)`.
- `Replica.View` has `nodes` in place of `shared`, `owner` and `entities`.
- The packets have another format, so update pages and servers together.
