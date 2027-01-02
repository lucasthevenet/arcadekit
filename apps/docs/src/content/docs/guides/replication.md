---
title: "Hide things from players"
topics: [replication]
---

In an ordinary [match](/guides/multiplayer/) every page runs the whole game, so a player can read all of it. That is fine for a race. It is not for a hand of cards, a fog of war or a world with more in it than a page should load.

For those, a room can send each page only some nodes, with only some of what is in them. The node is the same one at both ends then, and each end implements it in its own way:

- A **contract** says which data a page can know of a node, and which of it is for its owner alone. Nothing that is on no contract ever leaves the server.
- **In the room**, the rules implement the contract. They are ordinary game code and may know more than it says.
- **On the page**, a node follows the contract and decides what the player sees and hears.

The deck, the seed, what the others do and all else stays where it is.

It is a module of its own, `arcadekit/replication`. A game that does not import it loads none of it.

| | Ordinary match | Match with secrets |
| --- | --- | --- |
| A page has | The whole match | What its players may know |
| A page follows | Classes of the game, or contracts | Contracts |
| Your own move shows | At once | After a round trip to the server |
| The room is opened with | The game | The game and `shows` |
| The page opens it with | `Session.add` | `Replica.watch` |

A node that follows a contract works in both kinds of match. So you can start with an ordinary one, and list the contracts once the game has something to hide.

## Say what a page may know

This card table keeps the deck and the hands on the server. Everybody sees how many cards a player holds and has played, and each player sees their own cards.

The first file is for the page and the server. `Node.Contract` with a schema for each field is a contract that can be sent. `Replica.owner` marks a field that only the owner of the node gets. `Replica.define` lists the contracts of a match.

```ts
import { Effect, Option, Random, Schema } from "effect"
import { Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Interest, Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"

class Play extends Message.player("Cards.Play", { card: Schema.String }) {}

class Hand extends Node.Contract<Hand>()("Hand", {
  slot: Schema.Int,
  count: Schema.Int,
  played: Schema.Int,
  cards: Replica.owner(Schema.Array(Schema.String))
}) {}

const DuelView = Replica.define({ name: "Duel", version: 1, accepts: [Play], nodes: [Hand] })
```

The second file has the rules. `Node.implement` makes a class of nodes for the contract. Its `make` returns an Effect for each field, and whatever else the game needs.

```ts
const HandRules = Node.implement(Hand, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    const deck = yield* Random.shuffle(["Fox", "Hare", "Owl"])
    const cards = yield* Node.state(deck.slice(0, 2)), played = yield* Node.state(0)
    yield* Node.connect(Node.told(Play), Effect.fn(function*({ card }) {
      if (!(yield* cards.get).includes(card)) return
      yield* cards.update(all => all.filter(it => it !== card))
      yield* played.update(n => n + 1)
    }))
    return {
      slot: Effect.succeed(slot),
      count: Effect.map(cards.get, all => all.length),
      played: played.get,
      cards: cards.get,
      // On no contract, so it stays in the room.
      reserve: deck.slice(2)
    }
  })
})
class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.asVoid(Player.each("Hands", HandRules))
}) {}
const DuelGame = Node.simulation(Duel, { accepts: [Play], players: 2 })
```

- The owner of a node is the player in whose branch it is, such as one that `Player.each` made. In a game for one player everything is theirs. Nobody else is sent a field of `Replica.owner`, or learns that it changed.
- The rules always know their own secrets, so they offer the plain value. On a page the field is an `Option`, with nothing in it for other players and for whoever only watches.
- Several classes can implement the same contract. A page cannot tell a chest from a mimic then.
- A node of a class without a contract is not sent. What is below it is, as if it were one level up.
- Other rules can ask for `Node.all(Hand)` and get every node that implements it. `Node.all(HandRules)` has all that the class offers.

### Hide a whole node

A node is sent to everybody in the room, unless its rules say otherwise with `Replica.visibleTo`. Call it in `make`, as you do `Node.process`. This trap shows itself to the player who laid it, and to the others once it has gone off.

```ts
class Trap extends Node.Contract<Trap>()("Trap", { x: Schema.Finite }) {}

export const TrapRules = Node.implement(Trap, {
  make: Effect.fn(function*({ x }: { readonly x: number }) {
    const { id } = yield* Player.Me, sprung = yield* Node.state(false)
    yield* Replica.visibleTo(viewer => viewer.is(id) ? true : sprung.get)
    return { x: Effect.succeed(x), spring: sprung.set(true) }
  })
})
```

- The function answers `true` or `false`, or with an Effect of one. It runs in the node for each viewer and tick, so it can ask for the rest of the game.
- `viewer.is(id)` asks whether the viewer is that player. `viewer.player` has their `id` and `slot`, and is `null` for somebody who only watches.
- Everything below a hidden node is hidden as well. The page does not learn that there is one.
- A node without a contract can say it too, and so hide all that is below it.

### What to watch for

- A client can keep anything it was ever sent. Hiding a panel or a node does not take the knowledge back.
- Keep secret rules and content out of the client bundle. A page needs the first file alone.
- A field that is not marked with `Replica.owner` goes to everybody who sees the node. So a contract is all that you have to read to know what can leak of it.
- A number tells something too. A count of all monsters changes when one appears out of sight.
- So does a name. A monster called `goblin-3` says that there are two others somewhere.
- The node itself tells nothing. Each viewer has numbers of their own for nodes, in the order in which they got to see them. One that left and comes back has a new number, so a page cannot tell that it is the same one.
- Nodes that a viewer first sees in the same tick come in the order that they have in the game. Do not let that order say anything, such as by adding the trapped chest last.
- A field cannot be `undefined`. Use `Schema.NullOr` or `Schema.Option`.
- Signals and messages of the game are not sent. Count what happened in a field, and compare it in the follower.

## Host it

Give the listing to `Room.open` as `shows`. Every page of that room then gets its nodes and nothing else, and one that wants to run the game itself is refused. Everything else works as in any [room](/guides/server/).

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

`Replica.watch` opens a match that the page is only shown. Follow its contracts with [`Node.follow`](/guides/nodes/) and `Seat.follow`, as you follow the classes of a game. A follower gets an Effect for each field of the contract. It is there for as long as the node is shown, so a page that waits for the room has none yet.

```ts
/** What everybody sees of a player. */
class Place extends Node.Service<Place>()("Place", {
  make: ({ slot, count, played }: Node.Observed<typeof Hand>) => Effect.succeed({ slot, count, played })
}) {}
const PlaceView = Browser.node(Place, Effect.fn(function*(h, { slot, count, played }) {
  return h.li(`Player ${(yield* slot) + 1} holds ${yield* count} and has played ${yield* played}`)
}))

/** The cards of the player at one seat, which they always know. */
class Fan extends Node.Service<Fan>()("Fan", {
  make: ({ cards }: Node.Observed<typeof Hand>) => Effect.succeed({ cards: Effect.map(cards, Option.getOrElse(() => [])) })
}) {}
const FanView = Browser.node(Fan, Effect.fn(function*(h, { cards }) {
  return h.section((yield* cards).map(card => h.button.key(card).on("click", new Play({ card })).children(card)))
}))

class Lounge extends Node.Service<Lounge>()("Lounge", {
  make: Effect.gen(function*() {
    const table = yield* Replica.watch("Table", DuelView, { at: Session.room("table-1") })
    yield* Node.follow(Hand, Place, { in: table })
    yield* Seat.follow(Hand, Fan, { in: table })
    return { link: table.link }
  })
}) {}
const LoungeView = Browser.node(Lounge, h => h.main(h.ul(...h.nodes(PlaceView)), ...h.nodes(FanView)))
```

- `Node.follow` follows each node of a contract. Inside a follower it follows those below its own node.
- `Seat.follow` follows only the nodes in the branch of the player at each seat, which is the branch that `Player.each` made. So it is where the secrets of a player are.
- `Node.between(hand.x)` [blends the last two ticks](/guides/multiplayer/#blend-an-angle-a-rotation-or-a-list) for a node that draws. To put a follower where its node is, send `x` and `y` and pass them to `Node2D.bind`.
- `table.all(Hand)` has the plain data of every hand, for a node that draws them in one go or counts them.
- There is no `table.read`, because there is no game to ask.

The room answers as it does for `Session.add`, through a `Session.Transport` layer. The page asks it for `view Duel` and not for the game, which is what a server reads in `game` of a `Room.Caller`. `playing` says which seats play, and `Effect.succeed([])` asks to watch. The page leaves the room when the node ends. To change rooms, free the node and spawn another one.

### Two people at one machine

Each of them gets nodes of their own, with secrets of their own. In the branch of a seat, `Node.follow` and `all` have what the player there knows. Everywhere else they have what the first player of this machine knows, so draw what is for everybody there.

```ts
class Advice extends Node.Service<Advice>()("Advice", {
  make: Effect.fn(function*({ table }: { readonly table: Replica.Watched<typeof DuelView.nodes> }) {
    const { slot } = yield* Player.Me, best = yield* Node.state("")
    yield* Node.process(Effect.flatMap(table.all(Hand), hands =>
      best.set(Option.getOrUndefined(hands.find(hand => hand.slot === slot)?.cards ?? Option.none())?.[0] ?? "")))
    return { best: best.get }
  })
}) {}
const AdviceView = Browser.node(Advice, Effect.fn(function*(h, { best }) { return h.p(`Play ${yield* best}`) }))

class Hands extends Node.Service<Hands>()("Hands", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const table = yield* Replica.watch("Table", DuelView, { game: DuelGame, at })
    yield* Seat.follow(Hand, Fan, { in: table })
    yield* Seat.each("Advice", Advice, { in: table, props: () => ({ table }) })
  })
}) {}
export const HandsView = Browser.node(Hands, h => h.main(...h.nodes(FanView), ...h.nodes(AdviceView)))
```

### Practise at home with the same screen

`Hands` above passes the `game` as well. With that, `Replica.watch` also takes a match on this machine, as in `at: Session.here({ fill: 2 })`. The machine runs the game then, and the page still gets no more than each player here may know. So one screen serves practice and a room.

- Nothing is secret from whoever owns the machine at home. The rules and all cards are in its memory.
- A page that imports the game has the rules in its bundle. Leave `game` out where that matters. The match is then always in a room.
- `Session.add` runs the same game with no views at all. Its nodes can follow the same contracts, and a field of `Replica.owner` is an `Option` there too. Nothing hides a node from them, because the page has all of them.

### Send what a player does

- Buttons and axes travel to the room with each tick, as in an ordinary match. The nodes of the game hear them as usual.
- List [the messages a player may send](/guides/input/#send-what-carries-data) in `accepts`. This machine never sees the nodes of the game, so it cannot look up what they listen to. A message you leave out stays here. Buttons and axes need no entry.
- The page does not predict. A player sees their own move after one round trip. Play a sound or lift the card at once if you want to bridge that.
- `frozen` in the third argument of `Replica.watch` asks for a [pause](/guides/multiplayer/#pause-a-match-together), as for any match in a room. `paused` of the `link` tells about one.
- `lead` is how many ticks ahead of the newest view the client numbers its frames, eight by default. Give a slower link more. At the limit the client folds its frames together, so a press or a turn of the wheel is late and not lost.
- The page has to tick at the rate of the game. Pass `clock: Tick.fixed(30)` to `Browser.run` for a game with `rate: 30`.

## Show only what is near

For a fog of war, or for a world with many moving things, let each node be visible to those who are near. The room sends the nodes that are new, the fields that changed, and which nodes went.

```ts
class Boat extends Node.Contract<Boat>()("Boat", { slot: Schema.Int, x: Schema.Finite, y: Schema.Finite }) {}
const BayView = Replica.define({ name: "Bay", version: 1, nodes: [Boat], every: 3 })

/** What is near the boat of a viewer. */
const lookout = Replica.perViewer(Effect.fn(function*({ player }) {
  for (const boat of yield* Node.all(Boat)) {
    if ((yield* boat.slot) !== player?.slot) continue
    return Interest.radius({ x: yield* boat.x, y: yield* boat.y }, { enter: 40, exit: 45 })
  }
  // Whoever watches has no boat. They could tell a friend who plays, so they see none of them.
  return () => false
}))

const BoatRules = Node.implement(Boat, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, x = yield* Node.state(slot * 100), y = Effect.succeed(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + 60 * dt)))
    yield* Replica.visibleTo(Effect.fn(function*(viewer, known) {
      const near = yield* lookout(viewer)
      return near({ x: yield* x.get, y: yield* y }, known)
    }))
    return { slot: Effect.succeed(slot), x: x.get, y }
  })
})
class Bay extends Node.Service<Bay>()("Bay", { make: Effect.asVoid(Player.each("Boats", BoatRules)) }) {}
export const bay = Room.open(Node.simulation(Bay), { name: "bay", shows: BayView })
```

`known` says whether the viewer was shown the node until now, so a boat at the edge does not flicker. `Interest.box` and `Interest.regions` are the other ready-made tests.

`Replica.perViewer` works something out once for each viewer and tick. Without it, a thousand boats would look up the same viewer a thousand times.

The room asks each node for its fields once in a tick, and once more for what is for its owner, however many viewers there are. It asks the function of `Replica.visibleTo` for each of them. With very many nodes and viewers, raise `every`, or hide a whole region with the node above it: nobody asks about what is below.

## Delivery and limits

Each connection starts with a full snapshot. Later packets are deltas against a snapshot the client acknowledged. When a link falls behind, the room skips ticks and sends the newest one next. A client that lost its baseline asks for a full snapshot. A reconnect starts over with one. Change `version` whenever a contract changes. These are options of `Replica.define`, so both ends have the same ones.

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first packet |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 packets | Bounded history on each side of a connection |
| `maxNodes` | 10,000 | Nodes that one viewer is shown |
| `maxPacketBytes` | 1 MiB | Encoded packet size on each side, in addition to transport limits |

A rule or a field that throws, or a packet over a limit, ends the link of that page. The match goes on. Acknowledgements and refresh requests count as [packets of the link](/guides/server/#bound-network-work).

With a transport of your own, `Replica.publisher` makes the packets for one viewer and `Replica.receiver` reads them. Publishers of the same listing share their work.

## Test that nothing leaks

Play the same match twice and change only what one page may not know, such as the other hand. What the room sends that page has to be the same to the byte, apart from the random name of each stream. Keep every packet in the `send` of its connection and compare the two lists. This finds what you forgot about as well, which a search for known words does not.

Run `pnpm run test:replication` for a card game and a game with fog, each with two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible nodes and checks every reconstructed one.
