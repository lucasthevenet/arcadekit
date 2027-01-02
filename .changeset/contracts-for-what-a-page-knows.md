---
"arcadekit": minor
---

A room shows each player nodes. The contract says which data there is, and an implementation on the server says what each viewer sees of it.

```ts
// All that can ever be sent
class Hand extends Node.Contract<Hand>()("Hand", { count: Schema.Int, cards: Schema.Array(Schema.Int) }) {}
const TableView = Replica.define({ name: "Table", version: 2, nodes: [Hand] })

// On the server
const dealt = TableView.project(TableGame, [
  Replica.implement(Hand, HandRules, ({ id, cards }, viewer) => ({
    count: Effect.map(cards, all => all.length),
    cards: viewer.is(id) ? cards : []
  }))
])

// On the page
const table = yield* Replica.watch("Table", TableView, { at: Session.room("harbor") })
yield* Node.follow(Hand, HandSight, { in: table })
```

- **`Node.Contract<Self>()(id, fields)`** is a contract of plain data, with a schema for each field. It offers an Effect for each of them.
- **`Replica.implement(contract, rules, see)`** answers for one node and one viewer. `null` hides the node and all below it. A field that is not in the contract does not compile, and the server refuses it.
- **`Node.follow`, `Seat.follow` and `Node.between`** work in a match of `Replica.watch` as in any other. In the branch of a seat they have what the player there knows.
- **`Replica.perViewer(ask)`** works something out once for each viewer and tick, such as what is near them.
- A viewer has numbers of their own for the nodes they are shown. A node that comes back into sight has a new one.

What changed for a game that uses `arcadekit/replication`:

- `shared`, `owner` and `entity` of `Replica.define` are `nodes`, a list of contracts. The projection functions `shared`, `owner`, `entities`, `id`, `interest` and `entity` are implementations, in a list that `project` takes before its options.
- `view`, `views` and `model` of a watched match are gone. Follow the contracts, or read `match.all(Hand)`.
- `Replica.View` has `nodes` in place of `shared`, `owner` and `entities`, and `maxEntities` is `maxNodes`.
- `Replica.Commit` is gone. An implementation gets the node itself.
- The packets have another format, so update pages and servers together.
- An implementation is asked for each node and each viewer. With very many of both, hide a node above them or raise `every`.
