---
"arcadekit": minor
---

A room shows each player nodes. The contract of a node says which data a page can know, and which of it is for its owner alone. The rules implement the contract in the room, and a node of the page follows it and decides what the player sees.

```ts
// Both ends: all that can ever be sent
class Hand extends Node.Contract<Hand>()("Hand", {
  count: Schema.Int,
  cards: Replica.owner(Schema.Array(Schema.Int))
}) {}
const TableView = Replica.define({ name: "Table", version: 2, nodes: [Hand] })

// In the room
const HandRules = Node.implement(Hand, {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([7, 2])
    return { count: Effect.map(cards.get, all => all.length), cards: cards.get }
  })
})
const room = yield* Room.open(TableGame, { name: "harbor", shows: TableView })

// On the page
const table = yield* Replica.watch("Table", TableView, { at: Session.room("harbor") })
yield* Node.follow(Hand, HandSight, { in: table })
```

- **`Node.Contract<Self>()(id, fields)`** is a contract of plain data, with a schema for each field. It offers an Effect for each of them.
- **`Replica.owner(schema)`** keeps a field from everybody but the player in whose branch the node is. The rules offer the plain value, and a page gets an `Option`.
- **`Replica.visibleTo(rule)`** in `make` says who is shown the node. For others it is not there, and neither is anything below it.
- **`Replica.perViewer(ask)`** works something out once for each viewer and tick, such as what is near them.
- **`Node.follow`, `Seat.follow` and `Node.between`** work in a match of `Replica.watch` as in any other, so the same follower does for a match that the page runs. In the branch of a seat they have what the player there knows.
- **`Node.all`** of a class that implements a contract has all that the class offers.
- **`Replica.publisher`** is the other end of `Replica.receiver` for custom transports.
- A viewer has numbers of their own for the nodes they are shown. A node that comes back into sight has a new one.
- The viewers of a room share the work of reading and encoding a tick.

What changed for a game that uses `arcadekit/replication`:

- `shared`, `owner` and `entity` of `Replica.define` are `nodes`, a list of contracts.
- There are no projections. `shared`, `owner`, `entities` and `entity` are fields of the nodes that implement the contracts, and `interest` is `Replica.visibleTo`. `Room.open` takes the definition as `shows`.
- `every`, `keyframeEvery`, `history`, `maxNodes` and `maxPacketBytes` are options of `Replica.define`. `maxNodes` was `maxEntities`.
- `Replica.watch` takes the definition, and the `game` beside it for a match at home.
- `view`, `views` and `model` of a watched match are gone. Follow the contracts, or read `match.all(Hand)`.
- `Replica.View` has `nodes` in place of `shared`, `owner` and `entities`.
- The packets have another format, so update pages and servers together.
