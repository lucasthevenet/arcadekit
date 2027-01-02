---
"arcadekit": minor
---

A view of a match is declared, implemented and added as a node is, and each part of it can change without the others.

```ts
class TableView extends Replica.Contract("Table", {
  version: 1, accepts: [Play],
  shared: Schema.Int,
  owner: Schema.Array(Schema.String)
}) {}

const dealt = Replica.implement(TableView, CardGame, {
  shared: table => table.played,
  owner: Effect.fn(function*({ of }) { … yield* Player.Me … })
})
Room.open(CardGame, { name: "table-1", shows: Replica.deliver(dealt, { every: 3 }) })

const sorted = Replica.present(TableView, () => ({ owner }) => owner ? { owner: owner.toSorted() } : {})
const table = yield* Replica.add("Table", TableView, { at: Session.room("table-1"), present: [sorted] })
```

- **`shown` and `confirmed`** of `Replica.add` say whose word a page follows. `shown` is for drawing and always a guess. Sounds, scores and saves follow from `confirmed`, and the library refuses them from `shown`.
- **`Replica.present`** changes what a page shows. Nothing of it is confirmed, and nothing of it goes over the link.
- **Effects in a projection.** Each part is given the root node and may ask for services. Those that are missing are a type error of `Room.open` and `Replica.add`.
- **Interests** are parts that you put together: `Interest.player`, `spectator`, `everybody`, `any` and `by`.
- What is the same for everybody is made once in a tick, however many pages look.

**Breaking**

| Before | Now |
| --- | --- |
| `Replica.define({ name, version, … })` | `class View extends Replica.Contract(name, { version, … }) {}` |
| `View.project(Game, { shared: commit => …, owner: (commit, { member }) => … })` | `Replica.implement(View, Game, { shared: root => …, owner: root => … })`, with `Player.Me` in `owner` |
| `entities`, `id`, `entity` | `entities: { from, id, value }` |
| `interest: (commit, member) => test` | `interest: root => Interest.player(…)` |
| `every`, `keyframeEvery`, `history`, `maxEntities`, `maxPacketBytes` of a projection | `Replica.deliver(projection, { … })` |
| `Replica.watch` | `Replica.add` |
| `view`, `views` and `model` of a match | `own`, `all` and `first` of its `shown` and of its `confirmed` |
| `Replica.Watched<Shared, Entity, Owner>` | `Replica.Match<typeof View>` |

The packets did not change, so the protocol of a view is still 4.
