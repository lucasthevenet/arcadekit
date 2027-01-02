---
title: "Hide things from players"
topics: [replication]
---

In an ordinary [match](/guides/multiplayer/) every page runs the whole game, so a player can read all of it. That is fine for a race. It is not for a hand of cards, a fog of war or a world with more in it than a page should load.

For those, a room can send each page only what you choose. You choose it with **synchronizers**:

- A synchronizer is a small node that says some data of the match, such as how many cards are in a hand.
- **In the room**, a node of the game adds one as its child, and says where the data comes from and who may see it.
- **On the page**, another node follows the synchronizer and decides what the player sees and hears.

Nothing else leaves the server. The deck, the seed and what the others do stay where they are, and the rules stay ordinary game code. If you know Godot, this is its `MultiplayerSynchronizer`.

It is a module of its own, `arcadekit/replication`. A game that does not import it loads none of it.

| | Ordinary match | Match with secrets |
| --- | --- | --- |
| A page has | The whole match | What its players may know |
| A page follows | Every node of the game | Synchronizers |
| Your own move shows | At once | After a round trip to the server |
| The room is opened with | The game | The game and `shows` |
| The page opens it with | `Session.add` | `Replica.watch` |

A node that follows a synchronizer works in both kinds of match.

## Say what a page may know

This card table keeps the deck and the hands on the server. Everybody sees how many cards a player holds and has played, and each player sees their own cards.

The first file is for the page and the server. `Replica.Sync` defines a synchronizer, with a schema for each field. There are two, because not everybody may see the same. `Replica.define` lists them.

```ts
import { Effect, Random, Schema } from "effect"
import { Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Interest, Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"

class Play extends Message.player("Cards.Play", { card: Schema.String }) {}

/** For everybody. */
class HandSync extends Replica.Sync<HandSync>()("HandSync", {
  slot: Schema.Int,
  count: Schema.Int,
  played: Schema.Int
}) {}
/** For the player who holds them. */
class CardsSync extends Replica.Sync<CardsSync>()("CardsSync", { cards: Schema.Array(Schema.String) }) {}

const DuelView = Replica.define({ name: "Duel", version: 1, accepts: [Play], nodes: [HandSync, CardsSync] })
```

The second file has the rules. A hand is a node like any other, and it adds its synchronizers as children.

```ts
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    const deck = yield* Random.shuffle(["Fox", "Hare", "Owl"])
    const cards = yield* Node.state(deck.slice(0, 2)), played = yield* Node.state(0)
    yield* Node.connect(Node.told(Play), Effect.fn(function*({ card }) {
      if (!(yield* cards.get).includes(card)) return
      yield* cards.update(all => all.filter(it => it !== card))
      yield* played.update(n => n + 1)
    }))
    yield* HandSync.add("Sync", { slot, count: Effect.map(cards.get, all => all.length), played: played.get })
    yield* CardsSync.add("Cards", { cards: cards.get }, { visibleTo: "owner" })
    // No synchronizer says it, so it stays in the room.
    return { reserve: deck.slice(2) }
  })
}) {}
class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.asVoid(Player.each("Hands", Hand))
}) {}
const DuelGame = Node.simulation(Duel, { accepts: [Play], players: 2 })
```

- Each field is an Effect, which the room asks for news, or a plain value that stays the same.
- `visibleTo: "owner"` is for the player in whose branch the node is, such as one that `Player.each` made. In a game for one player that is everything. Others are not sent it, and do not learn that there is one or that it changed.
- Without `visibleTo` everybody in the room gets it, also whoever only watches.
- Several classes of nodes can add the same kind of synchronizer. A page cannot tell a chest from a mimic then.
- Add synchronizers in `make`, as every child that is always there.

### Hide a whole node

`visibleTo` can also be a function. This trap shows itself to the player who laid it, and to the others once it has gone off.

```ts
class TrapSync extends Replica.Sync<TrapSync>()("TrapSync", { x: Schema.Finite }) {}

export class Trap extends Node.Service<Trap>()("Trap", {
  make: Effect.fn(function*({ x }: { readonly x: number }) {
    const { id } = yield* Player.Me, sprung = yield* Node.state(false)
    yield* TrapSync.add("Sync", { x }, { visibleTo: viewer => viewer.is(id) ? true : sprung.get })
    return { spring: sprung.set(true) }
  })
}) {}
```

- The function answers `true` or `false`, or with an Effect of one. The room asks it for each viewer and tick. It runs in the synchronizer, so it can ask for the rest of the game.
- `viewer.is(id)` asks whether the viewer is that player. `viewer.player` has their `id` and `slot`, and is `null` for somebody who only watches.
- **The first listed synchronizer of a node stands for that node.** Whoever does not see it sees no others of the node either, and nothing that is further down in the tree. So to hide a tank with its guns, hide the first synchronizer of the tank.
- Put what most may see first, and what is for fewer after it. Were `CardsSync` the first one in `Hand`, the others could not see the count either.
- A node without a synchronizer is not sent, and hides nothing. What is below it looks as if it were one level up.

### What to watch for

- A client can keep anything it was ever sent. Hiding a panel or a node does not take the knowledge back.
- Keep secret rules and content out of the client bundle. A page needs the first file alone.
- Without `visibleTo` a synchronizer is for everybody. Search for `Sync.add` to see all that a page can be sent, and for whom.
- A number tells something too. A count of all monsters changes when one appears out of sight.
- So does a name. A monster called `goblin-3` says that there are two others somewhere.
- The synchronizer itself tells nothing. Each viewer has numbers of their own for them, in the order in which they got to see them. One that left and comes back has a new number, so a page cannot tell that it is the same one.
- Those that a viewer first sees in the same tick come in the order that they have in the game. Do not let that order say anything, such as by adding the trapped chest last.
- A field cannot be `undefined`. Use `Schema.NullOr` or `Schema.Option`.
- Signals and messages of the game are not sent. Count what happened in a field, and compare it in the follower.

## Host it

Give the listing to `Room.open` as `shows`. Every page of that room then gets its synchronizers and nothing else, and one that wants to run the game itself is refused. Everything else works as in any [room](/guides/server/).

```ts
const table = Effect.gen(function*() {
  const room = yield* Room.open(DuelGame, { name: "table-1", shows: DuelView, grace: 60 })
  yield* Effect.forkScoped(Room.pace(room))
  return room
})

/** Run this for each link whose account the server knows. */
const sit = Effect.fn(function*(room: Room.Room, account: string, link: Transport.Connection) {
  yield* room.admit(yield* Room.greet(link), { key: account, players: 1 })
})
```

## Show it

`Replica.watch` opens a match that the page is only shown. Follow its synchronizers with [`Node.follow`](/guides/nodes/) and `Seat.follow`, as you follow the nodes of a game. A follower gets an Effect for each field. It is there for as long as the synchronizer is shown, so a page that waits for the room has none yet.

```ts
/** What everybody sees of a player. */
class Place extends Node.Service<Place>()("Place", {
  make: ({ slot, count, played }: Node.Observed<typeof HandSync>) => Effect.succeed({ slot, count, played })
}) {}
const PlaceView = Browser.node(Place, Effect.fn(function*(h, { slot, count, played }) {
  return h.li(`Player ${(yield* slot) + 1} holds ${yield* count} and has played ${yield* played}`)
}))

/** The cards of the player at one seat. */
class Fan extends Node.Service<Fan>()("Fan", {
  make: ({ cards }: Node.Observed<typeof CardsSync>) => Effect.succeed({ cards })
}) {}
const FanView = Browser.node(Fan, Effect.fn(function*(h, { cards }) {
  return h.section((yield* cards).map(card => h.button.key(card).on("click", new Play({ card })).children(card)))
}))

class Lounge extends Node.Service<Lounge>()("Lounge", {
  make: Effect.gen(function*() {
    const table = yield* Replica.watch("Table", DuelView, { at: Session.room("table-1") })
    yield* Node.follow(HandSync, Place, { in: table })
    yield* Seat.follow(CardsSync, Fan, { in: table })
    return { link: table.link }
  })
}) {}
const LoungeView = Browser.node(Lounge, h => h.main(h.ul(...h.nodes(PlaceView)), ...h.nodes(FanView)))
```

- `Node.follow` follows every synchronizer of a class. Inside a follower it follows those below its own. So in `Place`, `Node.follow(CardsSync, …)` would find the cards of that hand, for the player who may see them.
- `Seat.follow` follows only those in the branch of the player at each seat, which is the branch that `Player.each` made. So it is where the secrets of a player are.
- `Node.between(x)` [blends the last two ticks](/guides/multiplayer/#blend-an-angle-a-rotation-or-a-list) for a node that draws. To put a follower where its node is, send `x` and `y` and pass them to `Node2D.bind`.
- `table.all(HandSync)` has the plain data of every hand, for a node that draws them in one go or counts them.
- There is no `table.read`, because there is no game to ask.

The room answers as it does for `Session.add`, through a `Session.Transport` layer. The page asks it for `view Duel` and not for the game, which is what a server reads in `game` of a `Room.Caller`. `playing` says which seats play, and `Effect.succeed([])` asks to watch. The page leaves the room when the node ends. To change rooms, free the node and spawn another one.

### Two people at one machine

Each of them gets what they may know, with secrets of their own. In the branch of a seat, `Node.follow` and `all` have what the player there knows. Everywhere else they have what the first player of this machine knows, so draw what is for everybody there.

```ts
class Advice extends Node.Service<Advice>()("Advice", {
  make: Effect.fn(function*({ table }: { readonly table: Replica.Watched<typeof DuelView.nodes> }) {
    const best = yield* Node.state("")
    yield* Node.process(Effect.flatMap(table.all(CardsSync), ([mine]) => best.set(mine?.cards[0] ?? "")))
    return { best: best.get }
  })
}) {}
const AdviceView = Browser.node(Advice, Effect.fn(function*(h, { best }) { return h.p(`Play ${yield* best}`) }))

class Hands extends Node.Service<Hands>()("Hands", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const table = yield* Replica.watch("Table", DuelView, { game: DuelGame, at })
    yield* Seat.follow(CardsSync, Fan, { in: table })
    yield* Seat.each("Advice", Advice, { in: table, props: () => ({ table }) })
  })
}) {}
export const HandsView = Browser.node(Hands, h => h.main(...h.nodes(FanView), ...h.nodes(AdviceView)))
```

### Practise at home with the same screen

`Hands` above passes the `game` as well. With that, `Replica.watch` also takes a match on this machine, as in `at: Session.here({ fill: 2 })`. The machine runs the game then, and the page still gets no more than each player here may know. So one screen serves practice and a room.

- Nothing is secret from whoever owns the machine at home. The rules and all cards are in its memory.
- A page that imports the game has the rules in its bundle. Leave `game` out where that matters. The match is then always in a room.
- `Session.add` runs the same game for a page that has all of it. Its nodes can follow the same synchronizers, and they find every one of them, whoever it is for. Use `Replica.watch` with `game` where one player at the machine must not see what is for another.

### Send what a player does

- Buttons and axes travel to the room with each tick, as in an ordinary match. The nodes of the game hear them as usual.
- List [the messages a player may send](/guides/input/#send-what-carries-data) in `accepts`. This machine never sees the nodes of the game, so it cannot look up what they listen to. A message you leave out stays here. Buttons and axes need no entry.
- The page does not predict. A player sees their own move after one round trip. Play a sound or lift the card at once if you want to bridge that.
- `frozen` in the third argument of `Replica.watch` asks for a [pause](/guides/multiplayer/#pause-a-match-together), as for any match in a room. `paused` of the `link` tells about one.
- `lead` is how many ticks ahead of the newest view the client numbers its frames, eight by default. Give a slower link more. At the limit the client folds its frames together, so a press or a turn of the wheel is late and not lost.
- The page has to tick at the rate of the game. Pass `clock: Tick.fixed(30)` to `Browser.run` for a game with `rate: 30`.

## Show only what is near

For a fog of war, or for a world with many moving things, let each synchronizer be visible to those who are near. The room sends those that are new, the fields that changed, and which nodes went.

```ts
class BoatSync extends Replica.Sync<BoatSync>()("BoatSync", { slot: Schema.Int, x: Schema.Finite, y: Schema.Finite }) {}
const BayView = Replica.define({ name: "Bay", version: 1, nodes: [BoatSync], every: 3 })

/** What is near the boat of a viewer. */
const lookout = Replica.perViewer(Effect.fn(function*({ player }) {
  for (const boat of yield* Node.all(BoatSync)) {
    if ((yield* boat.slot) !== player?.slot) continue
    return Interest.radius({ x: yield* boat.x, y: yield* boat.y }, { enter: 40, exit: 45 })
  }
  // Whoever watches has no boat. They could tell a friend who plays, so they see none of them.
  return () => false
}))

class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, x = yield* Node.state(slot * 100), y = 0
    yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + 60 * dt)))
    yield* BoatSync.add("Sync", { slot, x: x.get, y }, {
      visibleTo: Effect.fn(function*(viewer, known) {
        const near = yield* lookout(viewer)
        return near({ x: yield* x.get, y }, known)
      })
    })
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", { make: Effect.asVoid(Player.each("Boats", Boat)) }) {}
export const bay = Room.open(Node.simulation(Bay), { name: "bay", shows: BayView })
```

`known` says whether the viewer was shown it until now, so a boat at the edge does not flicker. `Interest.box` and `Interest.regions` are the other ready-made tests.

`Replica.perViewer` works something out once for each viewer and tick. Without it, a thousand boats would look up the same viewer a thousand times.

The room asks each synchronizer for its fields once in a tick, however many viewers there are. It asks the function of `visibleTo` for each of them. With very many of both, there are two ways to do less:

- **Look for news less often.** `every: 10` beside `visibleTo` has one synchronizer asked once in 10 ticks, such as for a score. `every` of `Replica.define` is how often the room sends anything at all. Who may see a synchronizer is asked each time something is sent, so nobody sees one for longer than they may.
- **Hide a whole region** with the first synchronizer of the node above it. Nobody asks about what is below.

## Delivery and limits

Each connection starts with a full snapshot. Later packets are deltas against a snapshot the client acknowledged. When a link falls behind, the room skips ticks and sends the newest one next. A client that lost its baseline asks for a full snapshot. A reconnect starts over with one. Change `version` whenever a synchronizer changes. These are options of `Replica.define`, so both ends have the same ones.

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first packet |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 packets | Bounded history on each side of a connection |
| `maxNodes` | 10,000 | Synchronizers that one viewer is shown |
| `maxPacketBytes` | 1 MiB | Encoded packet size on each side, in addition to transport limits |

A rule or a field that throws, or a packet over a limit, ends the link of that page. The match goes on. Acknowledgements and refresh requests count as [packets of the link](/guides/server/#bound-network-work).

With a transport of your own, `Replica.publisher` makes the packets for one viewer and `Replica.receiver` reads them. Publishers of the same listing share their work.

## Test that nothing leaks

Play the same match twice and change only what one page may not know, such as the other hand. What the room sends that page has to be the same to the byte, apart from the random name of each stream. Keep every packet in the `send` of its connection and compare the two lists. This finds what you forgot about as well, which a search for known words does not.

Run `pnpm run test:replication` for a card game and a game with fog, each with two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible nodes and checks every reconstructed one.
