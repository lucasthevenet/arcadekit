---
title: "State replication"
topics: [replication]
---

A peer of a [rollback session](/guides/multiplayer/) runs the whole game, so it holds the whole state. Replicate a view instead when a player must not know something. `Replica.define` declares what a client can receive. The authority projects each confirmed commit for each member, and nothing else leaves it. The checkpoint, the seed, the inputs and the private state of the other members stay on the server. The client shows what it receives and never runs the game.

## Declare what a peer may know

A definition has a `shared` value that everybody gets. It can add an `owner` value for one member alone and `entity` rows that come and go. This card table keeps the deck and the hands on the server. Everybody sees how many cards were played, and each member sees their own hand.

```ts
import { Effect, Option, Random, Schema } from "effect"
import { Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Interest, Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"

class Play extends Message.player("Cards.Play", { card: Schema.String }) {}

class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const deck = yield* Random.shuffle(["Fox", "Hare", "Owl"])
    const cards = yield* Node.state(deck.slice(0, 2)), played = yield* Node.state(0)
    yield* Node.connect(Node.told(Play), Effect.fn(function*({ card }) {
      if (!(yield* cards.get).includes(card)) return
      yield* cards.update(all => all.filter(it => it !== card))
      yield* played.update(n => n + 1)
    }))
    return { cards: cards.get, played: played.get }
  })
}) {}
class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.gen(function*() {
    const hands = yield* Player.each("Hands", Hand)
    return { hands: hands.all, of: hands.of }
  })
}) {}
const DuelGame = Node.simulation(Duel, { accepts: [Play], players: 2 })

const DuelView = Replica.define({
  name: "Duel", version: 1, accepts: [Play],
  shared: Schema.Int, owner: Schema.Array(Schema.String)
})

const dealt = DuelView.project(DuelGame, {
  shared: ({ read }) => read(Effect.fn(function*({ hands }) {
    let played = 0
    for (const hand of yield* hands) played += yield* hand.played
    return played
  })),
  owner: ({ read }, { member }) => read(({ of }) => Effect.flatMap(of(member), Option.match({
    onNone: () => Effect.succeed<readonly string[]>([]),
    onSome: hand => hand.cards
  })))
})
```

A projection reads a `Replica.Commit`. `read` asks the root node something, private parts included. `tick` is the tick of the commit and `roster` holds the ids of everybody in the match, in slot order. `model` is what the game [shows](/guides/nodes/#say-what-the-page-may-show). Deciding what leaves the server is the projection's job.

- `owner` runs once per member. Its second argument has their `slot`, which stays when somebody else leaves. A spectator never receives an owner payload.
- Keep projections synchronous and explicit. The codecs reject unexpected fields, but a field you put into `shared` or `entity` is visible to everyone who gets it.
- A client can keep anything it was ever sent. Hiding a panel or removing a row does not take the knowledge back.
- Keep secret rules and content out of the client bundle. A client needs the definition and its view. It does not need the nodes of the game.

## Host the projection

Give the projection to `Room.open` as `shows`. Every link of that room then receives a projection and nothing else, and a page that wants to run the game itself is refused. Everything else works as in any [room](/guides/server/).

```ts
const table = Effect.gen(function*() {
  const room = yield* Room.open(DuelGame, { name: "table-1", shows: dealt, grace: 60 })
  yield* Effect.forkScoped(Room.pace(room))
  return room
})

/** Run this for each link whose account the server knows. */
const sit = Effect.fn(function*(room: Room.Room, account: string, link: Transport.Connection) {
  yield* room.admit(yield* Room.greet(link), { key: account, players: 1 })
})
```

## Show it

`Session.watch` opens a match that the page sees only through a view of it. `views` has the newest `Replica.View` of each player at this machine, or that of a spectator when nobody here plays. It is empty until the first one arrives.

```ts
class Lounge extends Node.Service<Lounge>()("Lounge", {
  make: Effect.gen(function*() {
    const table = yield* Session.watch("Table", DuelView, { at: Session.room("table-1") })
    return { felt: table.views, link: table.link }
  })
}) {}
const LoungeView = Browser.node(Lounge, Effect.fn(function*(h, { felt }) {
  const [seen] = yield* felt
  if (!seen) return h.p("Finding a table")
  const { owner = [], shared } = seen
  return h.main(
    h.p(`${shared} played`),
    owner.map(card => h.button.key(card).on("click", Cards.Play({ card })).children(card))
  )
}))
```

The room answers as it does for `Session.add`, through a `Session.Transport` layer. `playing` says which seats play, and `Effect.succeed([])` asks to watch. The page leaves the room when the node ends. To change rooms, free the node and spawn another one.

### Show each person their own part

Two people at one machine have two views, each with secrets of its own. In the branch of a seat, `view` of the match is that of its player:

```ts
type Table = Session.Watched<number, never, readonly string[]>

class Fan extends Node.Service<Fan>()("Fan", {
  make: Effect.fn(function*({ table }: { readonly table: Table }) {
    const { slot } = yield* Player.Me
    return { slot, view: table.view }
  })
}) {}
const FanView = Browser.node(Fan, Effect.fn(function*(h, { slot, view }) {
  const seen = yield* view
  if (Option.isNone(seen)) return h.p("Dealing")
  const { owner = [] } = seen.value
  return h.section.attr("aria-label", `Player ${slot + 1}`).children(
    owner.map(card => h.button.key(card).on("click", Cards.Play({ card })).children(card))
  )
}))

class Hands extends Node.Service<Hands>()("Hands", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const table = yield* Session.watch("Table", dealt, { at })
    yield* Seat.each("Fans", Fan, { in: table, props: () => ({ table }) })
  })
}) {}
export const HandsView = Browser.node(Hands, h => h.main(...h.nodes(FanView)))
```

`Player.Me` has the `id` and the `slot` of the player, so a page can lay out the table from their side.

### Practise at home with the same screen

`Hands` above is given `dealt`, the projection, and not `DuelView`. With the projection, `Session.watch` also takes a match on this machine, as in `at: Session.here({ fill: 2 })`. The machine runs the game then, and the page still sees no more than the view of each player here. So one screen serves practice and a room.

- Nothing is secret from whoever owns the machine at home. The rules and all cards are in its memory.
- The projection holds the game, so whoever imports it has the rules in their bundle. Import only the view where that matters. The match is then always in a room.

- Buttons and axes travel to the authority with each tick, as in a rollback session. The nodes of the game hear them as usual.
- List [the messages a player may send](/guides/input/#send-what-carries-data) in `accepts`. This machine never sees the nodes of the game, so it cannot look up what they listen to. A message you leave out stays here. Buttons and axes need no entry.
- A replicated client does not predict. A player sees their own move after one round trip. The outcome arrives in a later view, and there is no receipt.
- `frozen` in the third argument of `Session.watch` asks for a [pause](/guides/multiplayer/#pause-a-match-together), as for any match of several machines. `paused` of the `link` tells about one.
- `lead` is how many ticks ahead of the newest view the client numbers its frames, eight by default. Give a slower link more. At the limit the client folds its frames together, so a press or a turn of the wheel is late and not lost.

## Send rows and only the ones in reach

Give the definition an `entity` codec and the projection an `entities` source to send many moving things. The host sends the rows that are new or changed and the IDs of the rows that went.

```ts
class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.gen(function*() {
    const { id: player } = yield* Player.Me
    const x = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + 60 * dt)))
    return { spot: Effect.map(x.get, x => ({ player, x, y: 0 })) }
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.gen(function*() {
    const boats = yield* Player.each("Boats", Boat)
    return { spots: Effect.flatMap(boats.all, Effect.forEach(boat => boat.spot)) }
  })
}) {}
const BayGame = Node.simulation(Bay)

const BayView = Replica.define({
  name: "Bay", version: 1, shared: Schema.Null,
  entity: Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
})
const nearby = BayView.project(BayGame, {
  every: 3,
  shared: () => null,
  entities: ({ read }) => read(bay => bay.spots),
  id: boat => boat.player,
  entity: ({ x, y }) => ({ x, y }),
  interest({ read }, member) {
    const mine = read(bay => bay.spots).find(boat => boat.player === member)
    if (mine === undefined) return () => true
    const near = Interest.radius(mine, { enter: 40, exit: 45 })
    return (boat, known) => near(boat, known)
  }
})
```

`interest` runs once per member and picks the rows that member gets. The second argument says whether they already have the row, so a boat at the edge does not flicker. `Interest.box` and `Interest.regions` are the other ready-made tests.

`model` holds the newest view, if any. `Node.between(table.model, mix)` [blends the last two](/guides/multiplayer/#blend-an-angle-a-rotation-or-a-list) for a node that draws, where `table` is what `Session.add` returned.

## Delivery and limits

Each connection starts with a full snapshot. Later packets are deltas against a snapshot the client acknowledged. When a link falls behind, the host skips views and sends the newest one next. A client that lost its baseline asks for a full snapshot. A reconnect starts over with one. Change `version` whenever the shape of the view changes.

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first view |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 views | Bounded history on each side of a connection |
| `maxEntities` | 10,000 | Visible rows per snapshot |
| `maxPacketBytes` | 1 MiB | Encoded view size on each side, in addition to transport limits |

A projection that throws, or a view over a limit, ends that peer's link. The match goes on. Acknowledgements and refresh requests count as [packets of the link](/guides/server/#bound-network-work).

Run `pnpm run test:replication` for touch controls, two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible entities and checks every reconstructed view.
