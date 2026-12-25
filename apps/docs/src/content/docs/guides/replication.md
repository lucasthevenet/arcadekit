---
title: "State replication"
topics: [replication]
---

A peer of a [rollback session](/guides/multiplayer/) runs the whole simulation, so it holds the whole state. Replicate a view instead when a player must not know something. `Replica.define` declares what a client can receive. The authority projects each confirmed commit for each member, and nothing else leaves it. The checkpoint, the seed, the inputs and the other members' private models stay on the server. The client shows what it receives and never runs the simulation.

## Declare what a peer may know

A definition has a `shared` value that everybody gets. It can add an `owner` value for one member alone and `entity` rows that come and go. This card table keeps the deck and the hands on the server. Everybody sees how many cards were played, and each member sees their own hand.

```ts
import { Effect, Schema } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Interest, Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const Cards = Input.actions("Cards", { Play: Input.choice({ card: Schema.String }) })

const Hand = Scene.simulation({
  name: "Hand", key: Player.Id, model: Schema.Struct({ cards: Schema.Array(Schema.String), played: Schema.Int }),
  input: Cards
})
const Duel = Scene.simulation({ name: "Duel" })

const HandLogic = Hand.logic({
  init: $ => ({ cards: ["Fox", "Hare", "Owl"].slice(0, 2 + Math.floor($.random() * 2)), played: 0 }),
  on: {
    Play: ($, { card }) => $.model.cards.includes(card)
      ? $.evolve({ cards: cards => cards.filter(it => it !== card), played: n => n + 1 })
      : $
  }
})
const DuelLogic = Duel.logic({
  children: ({ players }) => ({ hands: players.map(key => Scene.child(HandLogic, { key })) })
})

const DuelView = Replica.define({
  name: "Duel", version: 1, input: Cards,
  shared: Schema.Int, owner: Schema.Array(Schema.String)
})

const dealt = DuelView.project(DuelLogic, {
  shared: $ => [...$.all(Hand).values()].reduce((sum, hand) => sum + hand.played, 0),
  owner: ($, { member }) => $.get(Hand, member)?.cards ?? []
})
```

A projection reads a `Replica.Commit`. `$.model` is the root model and `$.roster` the members in slot order. `$.get(Scene, key)` and `$.all(Scene)` read any scene of the simulation, private parts included. Deciding what leaves the server is the projection's job.

- `owner` runs once per member. A spectator never receives an owner payload.
- Keep projections synchronous and explicit. The codecs reject unexpected fields, but a field you put into `shared` or `entity` is visible to everyone who gets it.
- A client can keep anything it was ever sent. Hiding a panel or removing a row does not take the knowledge back.
- Keep secret rules and content out of the client bundle. A client needs the definition and its view. It does not need the logic of the simulation.

## Host the projection

Pass the projection to `SessionHost.host` as `replication`. Every connection of that host then receives a projection and nothing else. Seats, spectators, policies, recordings and `SessionHost.pace` work as they do for any [host](/guides/server/).

```ts
const table = Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(DuelLogic, { room: "table-1", seats: 2 }), {
    match: "table-1", signature: "duel/1", replication: dealt
  })
  const seat = yield* host.admit()
  const [client, connection] = yield* Transport.pair()
  yield* seat.serve(connection)
  yield* host.advance()
  return yield* client.receive // The first view of this member, as a packet.
})
```

## Show it

`Session.replica` places the received view in a local scene tree. `DuelView.scene` is a scene whose model is the newest `Replica.View`. Draw it like any other scene.

```ts
const FeltView = Browser.scene(DuelView.scene).make({
  view: (h, { owner, shared }) => h.main(
    h.p(`${shared} played`),
    ...(owner ?? []).map(card => h.button.on("click", Cards.Play({ card })).children(card))
  )
})

const Lounge = Scene.local({ name: "Lounge" })
const LoungeLogic = Lounge.logic({
  children: () => ({ table: Session.replica(DuelView.scene, { room: "table-1" }) })
})
const LoungeView = Browser.scene(LoungeLogic).make({
  view: h => h.links.table?.status === "live" ? h.children.table(FeltView) : h.p("Finding a table")
})
```

The room answers as it does for `Session.online`, through a `Session.Transport` layer. `seats: 0` asks to watch. A child that names another `room` leaves the old one and joins the new one. The scene appears when the first view arrives.

- Buttons and axes travel to the authority with each tick, as in a rollback session. The scenes of the simulation handle them as usual.
- List the choices a view may make in `input`. This machine never sees the scenes of the simulation, so it cannot look up what they listen to. A choice you leave out stays here. Buttons and axes need no entry.
- A replicated client does not predict. A player sees their own move after one round trip. The outcome arrives in a later view, and there is no receipt.
- `frozen` asks for a [pause](/guides/multiplayer/#pause-a-match-together) as on `Session.online`, and `h.links.table.paused` tells about one.
- `lead` is how many ticks ahead of the newest view the client numbers its frames, eight by default. Give a slower link more. At the limit the client folds its frames together, so a press or a turn of the wheel is late and not lost.

## Send rows and only the ones in reach

Give the definition an `entity` codec and the projection an `entities` source to send many moving things. The host sends the rows that are new or changed and the IDs of the rows that went.

```ts
const Boat = Scene.simulation({
  name: "Boat", key: Player.Id, model: Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
})
const BoatLogic = Boat.logic({ init: () => ({ x: 0, y: 0 }), step: $ => $.evolve({ x: x => x + 1 }) })
const Bay = Scene.simulation({ name: "Bay" })
const BayLogic = Bay.logic({
  children: ({ players }) => ({ boats: players.map(key => Scene.child(BoatLogic, { key })) })
})

const BayView = Replica.define({
  name: "Bay", version: 1, shared: Schema.Null,
  entity: Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
})
const nearby = BayView.project(BayLogic, {
  every: 3,
  shared: () => null,
  entities: $ => $.all(Boat),
  id: ([member]) => member,
  entity: ([, { x, y }]) => ({ x, y }),
  interest($, member) {
    const mine = member === null ? undefined : $.get(Boat, member)
    if (mine === undefined) return () => true
    const near = Interest.radius(mine, { enter: 40, exit: 45 })
    return ([, boat], known) => near(boat, known)
  }
})
```

`interest` runs once per member and picks the rows that member gets. The second argument says whether they already have the row, so a boat at the edge does not flicker. `Interest.box` and `Interest.regions` are the other ready-made tests.

The scene shows the newest view. `h.lerp(view => …)` blends the last two, as it blends two ticks of any other scene. The page around it writes `h.lerp(Scene, view => …)` with the scene it shows.

## Delivery and limits

Each connection starts with a full snapshot. Later packets are deltas against a snapshot the client acknowledged. When a link falls behind, the host skips views and sends the newest one next. A client that lost its baseline asks for a full snapshot. A reconnect starts over with one. Change `version` whenever the shape of the view changes.

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first view |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 views | Bounded history on each side of a connection |
| `maxEntities` | 10,000 | Visible rows per snapshot |
| `maxPacketBytes` | 1 MiB | Encoded view size on each side, in addition to transport limits |

A projection that throws, or a view over a limit, ends that peer's link. The match goes on. The host counts acknowledgements and refresh requests in the peer's [`inputBudget`](/guides/server/#bound-network-work).

Run `pnpm run test:replication` for touch controls, two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible entities and checks every reconstructed view.
