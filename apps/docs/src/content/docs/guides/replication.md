---
title: "Hide things from players"
topics: [replication]
---

In an ordinary [match](/guides/multiplayer/) every page runs the whole game, so a player can read all of it. That is fine for a race. It is not for a hand of cards, a fog of war or a world with more in it than a page should load.

For those, a room can send each page a view in place of the match. You write the rules as for any other game. Then you say, in one place, what everybody may see and what only one player may. The deck, the seed, what the others do and all else that you did not name stays on the server.

It is a module of its own, `arcadekit/replication`. A game that does not import it loads none of it.

| | Ordinary match | Match with views |
| --- | --- | --- |
| A page has | The whole match | What its players may know |
| Your own move shows | At once | After a round trip to the server |
| The room is opened with | The game | The game and `shows` |
| The page opens it with | `Session.add` | `Replica.add` |

So start with an ordinary match, and add a view once the game has something to hide. The rules do not change then.

Each question has a place of its own, and you can change one without the others:

| Question | Answered by | Runs on |
| --- | --- | --- |
| What may a page know? | `Replica.Contract` | Both |
| How is that made of the game? | `Replica.implement` | The server |
| Who gets which of the things that come and go? | [`Interest`](#show-only-what-is-near) | The server |
| How often is it sent, and how much? | [`Replica.deliver`](#delivery-and-limits) | The server |
| How does a page show it? | [`Replica.present`](#show-it-in-another-way) and the nodes of the page | The page |

## Say what a page may know

A contract has a `shared` value that everybody gets. It can add an `owner` value for one player alone, and an `entity` for each thing that comes and goes. `Replica.implement` says how those are made of a game, as `Node.implement` does for a contract of a node. This card table keeps the deck and the hands on the server. Everybody sees how many cards were played, and each player sees their own hand.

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

class DuelView extends Replica.Contract("Duel", {
  version: 1, accepts: [Play],
  shared: Schema.Int, owner: Schema.Array(Schema.String)
}) {}

const dealt = Replica.implement(DuelView, DuelGame, {
  shared: Effect.fn(function*({ hands }) {
    let played = 0
    for (const hand of yield* hands) played += yield* hand.played
    return played
  }),
  owner: Effect.fn(function*({ of }) {
    const hand = yield* of((yield* Player.Me).id)
    return Option.isNone(hand) ? [] : yield* hand.value.cards
  })
})
```

The class is also the type of its views, so a function that takes a `DuelView` takes what a page has.

Each part is given the root node and may ask for all of it, private parts included. Deciding what leaves the server is the job of the projection. A part answers with a value or an Effect. `Node.tick` is the tick it reads, and a service that it asks for has to be there where the room is opened.

- `shared` runs once in a tick, and everybody gets the same. So it cannot ask for `Player.Me`, and that is a type error.
- `owner` runs once for each player, who is `Player.Me`. Their `slot` stays when somebody else leaves. A spectator never receives an owner payload.
- Keep projections synchronous and explicit. The codecs reject unexpected fields, but a field you put into `shared` or `entity` is visible to everyone who gets it.
- A client can keep anything it was ever sent. Hiding a panel or removing a row does not take the knowledge back.
- Keep secret rules and content out of the client bundle. A client needs the contract. It does not need the nodes of the game. Put them into two files, because whoever imports the projection has the game as well.
- An id tells something too. Rows called `goblin-1` and `goblin-3` say that there is a second one somewhere. Use ids that carry nothing, and do not count up in the order in which hidden things appear.
- So does a number. A count of all monsters in `shared` changes when one appears out of sight.

## Host the projection

Give the projection to `Room.open` as `shows`. Every page of that room then receives a view and nothing else, and one that wants to run the game itself is refused. Everything else works as in any [room](/guides/server/).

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

`Replica.add` opens a match that the page sees only through a view of it. What it gives has two halves, so each line of a page says whose word it follows:

- `shown` is what the players see now. Draw this.
- `confirmed` is what the server has said. Nothing takes it back, so a sound, a score or a save follows from this.

Each half has `all`, with the newest view of each player at this machine, or that of a spectator when nobody here plays. `first` is the first of them, and [`own`](#show-each-person-their-own-part) is that of one player. All are empty until the first view arrives.

```ts
class Lounge extends Node.Service<Lounge>()("Lounge", {
  make: Effect.gen(function*() {
    const table = yield* Replica.add("Table", DuelView, { at: Session.room("table-1") })
    return { felt: table.shown.all, link: table.link }
  })
}) {}
const LoungeView = Browser.node(Lounge, Effect.fn(function*(h, { felt }) {
  const [seen] = yield* felt
  if (!seen) return h.p("Finding a table")
  const { owner = [], shared } = seen
  return h.main(
    h.p(`${shared} played`),
    owner.map(card => h.button.key(card).on("click", new Play({ card })).children(card))
  )
}))
```

The room answers as it does for `Session.add`, through a `Session.Transport` layer. The page asks it for `view Duel` and not for the game, which is what a server reads in `game` of a `Room.Caller`. `playing` says which seats play, and `Effect.succeed([])` asks to watch. The page leaves the room when the node ends. To change rooms, free the node and spawn another one.

### Show each person their own part

Two people at one machine have two views, each with secrets of its own. In the branch of a seat, `own` is the view of its player:

```ts
type Table = Replica.Match<typeof DuelView>

class Fan extends Node.Service<Fan>()("Fan", {
  make: Effect.fn(function*({ table }: { readonly table: Table }) {
    const { slot } = yield* Player.Me
    return { slot, view: table.shown.own }
  })
}) {}
const FanView = Browser.node(Fan, Effect.fn(function*(h, { slot, view }) {
  const seen = yield* view
  if (Option.isNone(seen)) return h.p("Dealing")
  const { owner = [] } = seen.value
  return h.section.attr("aria-label", `Player ${slot + 1}`).children(
    owner.map(card => h.button.key(card).on("click", new Play({ card })).children(card))
  )
}))

class Hands extends Node.Service<Hands>()("Hands", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const table = yield* Replica.add("Table", dealt, { at })
    yield* Seat.each("Fans", Fan, { in: table, props: () => ({ table }) })
  })
}) {}
export const HandsView = Browser.node(Hands, h => h.main(...h.nodes(FanView)))
```

`Player.Me` has the `id` and the `slot` of the player, so a page can lay out the table from their side.

### Practise at home with the same screen

`Hands` above is given `dealt`, the projection, and not `DuelView`. With the projection, `Replica.add` also takes a match on this machine, as in `at: Session.here({ fill: 2 })`. The machine runs the game then, and the page still sees no more than the view of each player here. So one screen serves practice and a room.

- Nothing is secret from whoever owns the machine at home. The rules and all cards are in its memory.
- The projection holds the game, so whoever imports it has the rules in their bundle. Import only the contract where that matters. The match is then always in a room.

### Show it in another way

A page may want to show a view differently from how it came, such as a hand in order, or a boat that stays for a moment after the fog took it. `Replica.present` says how, and `present` lists what a page wants of it.

```ts
const sorted = Replica.present(DuelView, () => ({ owner }) => owner ? { owner: owner.toSorted() } : {})

class Sorted extends Node.Service<Sorted>()("Sorted", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const table = yield* Replica.add("Table", dealt, { at, present: [sorted] })
    yield* Seat.each("Fans", Fan, { in: table, props: () => ({ table }) })
  })
}) {}
```

The outer function runs once for each player at the machine, so a variable in it remembers something for that player alone. The inner one runs in every tick of the page. It gets the view as the ones before it in the list left it, and answers with what it changes.

Only `shown` changes. `confirmed` stays what the server said, and the room neither hears nor sends anything for it. A presentation has the view and nothing else, so it cannot tell a player more than they were sent.

Use one for what the whole screen should agree on. What only one node draws belongs in that node.

What a node keeps of `shown` is a guess, as with `match.predicted` of an ordinary match, also while nothing presents it. It can be drawn. A sound, a save or `Node.confirmed` that follows from it is refused, and the error names the state. Read `confirmed` there.

### Send what a player does

- Buttons and axes travel to the room with each tick, as in an ordinary match. The nodes of the game hear them as usual.
- List [the messages a player may send](/guides/input/#send-what-carries-data) in `accepts`. This machine never sees the nodes of the game, so it cannot look up what they listen to. A message you leave out stays here. Buttons and axes need no entry.
- The page does not predict. A player sees their own move after one round trip. Play a sound or lift the card at once if you want to bridge that.
- `frozen` in the third argument of `Replica.add` asks for a [pause](/guides/multiplayer/#pause-a-match-together), as for any match in a room. `paused` of the `link` tells about one.
- `lead` is how many ticks ahead of the newest view the client numbers its frames, eight by default. Give a slower link more. At the limit the client folds its frames together, so a press or a turn of the wheel is late and not lost.
- The page has to tick at the rate of the game. Pass `clock: Tick.fixed(30)` to `Browser.run` for a game with `rate: 30`.

## Show only what is near

For a fog of war, or for a world with many moving things, give the contract an `entity` codec, and the projection its `entities` and an `interest`. The room sends the rows that are new or changed and the IDs of the rows that went.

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

class BayView extends Replica.Contract("Bay", {
  version: 1, shared: Schema.Null,
  entity: Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
}) {}
const nearby = Replica.implement(BayView, BayGame, {
  shared: () => null,
  entities: {
    from: ({ spots }) => spots,
    id: boat => boat.player,
    value: ({ x, y }) => ({ x, y })
  },
  // Whoever watches has no boat. They could tell a friend who plays, so they see none of the others.
  interest: ({ spots }) => Interest.player(Effect.zipWith(spots, Player.Me, (all, { id }) => {
    const mine = all.find(boat => boat.player === id)
    return mine ? Interest.radius(mine, { enter: 40, exit: 45 }) : Interest.none
  }))
})
```

`from` and `value` run once in a tick, however many players there are. `interest` runs once for each of them and answers with a test that picks what they get. A thing that it leaves out does not reach the page in any form. The test may look at all that `from` gave, also at what `value` leaves out. Its second argument says whether the player has the thing already, so a boat at the edge does not flicker.

Interests are small parts that you put together:

| | Who or what it is about |
| --- | --- |
| `Interest.player(effect)` | A player, who is `Player.Me` in the Effect. A spectator gets nothing of it |
| `Interest.spectator(test)` | Whoever only watches |
| `Interest.everybody(test)` | Both |
| `Interest.any(a, b)` | What one of these lets through |
| `Interest.all`, `Interest.none` | An interest that lets all through, and a test that lets nothing through |
| `Interest.by(part, test)` | A test of one part, as in `Interest.by(boat => boat.hull, near)` |
| `Interest.radius`, `Interest.box`, `Interest.regions` | Ready-made tests |

So a fleet that everybody sees, with the mines only near each boat, is `Interest.any(Interest.everybody(isBoat), Interest.player(minesNearby))`. Name the root in `interest` also when you do not use it, as in `_ => Interest.everybody(...)`. TypeScript then knows what the things are.

`Node.between(table.shown.first, mix)` [blends the last two](/guides/multiplayer/#blend-an-angle-a-rotation-or-a-list) for a node that draws, where `table` is what `Replica.add` returned.

## Delivery and limits

Each connection starts with a full snapshot. Later packets are deltas against a snapshot the client acknowledged. When a link falls behind, the room skips views and sends the newest one next. A client that lost its baseline asks for a full snapshot. A reconnect starts over with one. Change `version` whenever the shape of the view changes.

`Replica.deliver` changes how a projection is sent, and not what is in it. So one projection can serve rooms of several sizes:

```ts
const calm = Effect.gen(function*() {
  return yield* Room.open(BayGame, { name: "bay", shows: Replica.deliver(nearby, { every: 3 }) })
})
```

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first view |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 views | How many views the room remembers for a page that is slow to answer |
| `maxEntities` | 10,000 | Visible rows per snapshot |
| `maxPacketBytes` | 1 MiB | Encoded size of a view, in addition to transport limits |

A projection that throws, or a view over a limit, ends the link of that page. The match goes on. Acknowledgements and refresh requests count as [packets of the link](/guides/server/#bound-network-work).

## Test that nothing leaks

Play the same match twice and change only what one page may not know, such as the other hand. What the room sends that page has to be the same to the byte, apart from the random name of each stream. Keep every packet in the `send` of its connection and compare the two lists. This finds what you forgot about as well, which a search for known words does not.

Run `pnpm run test:replication` for a card game and a game with fog, each with two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible entities and checks every reconstructed view.
