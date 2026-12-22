---
title: "State replication"
topics: [replication]
---

Use `Replica.define` to specify exactly what a client can receive. The projection you supply to `view.make` runs on the authority and selects the data for each connection. With a projection installed, the server sends views of **confirmed state**. Scene checkpoints, input batches, random state and rollback history stay on the server. The host still supports prediction, rollback, policies and `Replay.record`. Clients render the received views without running the simulation locally.

```ts
import { Effect, Schema } from "effect"
import { Interest, Replica } from "arcadekit/replication"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Race } from "./examples/multiplayer/multiplayer.ts"

const standings = Replica.define({
  name: "race", version: 1,
  shared: Schema.String, entity: Schema.Struct({ x: Schema.Finite }),
  owner: Schema.Struct({ dashReady: Schema.Int }),
  interpolate: (a, b, t) => ({ x: a.x + (b.x - a.x) * t })
})

const replication = standings.make({
  game: Race,
  every: 3,
  shared: () => "Final",
  owner: ({ model }, { player }) => ({ dashReady: model.ready[player] }),
  entities: ({ model }) => Race.players.map(id => ({ id, x: model[id], y: 0 })),
  id: car => car.id,
  interest({ model }, player) {
    if (player === null) return () => true
    return Interest.radius({ x: model[player], y: 0 }, { enter: 40, exit: 45 })
  },
  entity: car => ({ x: car.x })
})

const session = Effect.scoped(Effect.gen(function*() {
  const server = yield* ServerHost.start(Race, {}, { match: crypto.randomUUID(), replication })
  const [link, peer] = yield* Transport.pair()
  const member = yield* server.claim({ player: "coral" })
  yield* Effect.forkScoped(member.serve(peer))
  const pilot = yield* Replica.player(standings, Race, "coral", link)
  yield* pilot.send(pilot.latest.tick + 2, { move: 1 }, [new Dash()])
  const view = yield* pilot.next
  return pilot.sample(view.tick - 1.5)
}))
```

## Keep a hand private

A view can omit entities entirely. For a card game, keep the deck and hands on the server. Publish a count to everyone and select a hand by the confirmed member ID.

```ts
const DuelView = Replica.define({
  name: "Duel", version: 1, messages: [PlayCard],
  shared: Schema.Int, owner: Schema.Array(Schema.String)
})

const replication = DuelView.make({
  scene: Duel,
  shared: ({ model }) => model.played,
  owner: ({ model }, { member }) => model.hands[member] ?? []
})
```

Pass this projection to `ServerHost.start` or `ServerHost.open`. The host binds the seat order. The optional `scene` field lets TypeScript infer the model when the projection is declared separately. Inline projections can infer it from the host. Use `game` for a pre-bound game when you need to call `.open` on the plan yourself. If the public contract lists messages, they must match the player messages declared by the authority.

A spectator never receives an owner payload. A private publisher rejects a change of member. Reconnecting creates a new publisher. The [seat and view tests](../../../../../../test/seat-views.test.ts) check the packets for two players, a replacement and a spectator. The current host still schedules inputs by tick and can roll back unconfirmed state.

## A kernel session

The same guarantee holds for a session hosted by `SessionHost`. Declare the projection with `project` instead of `make`: it reads a `Replica.Commit` of the committed tree rather than an old scene's state, with the root model as `$.model`, the members in slot order as `$.roster`, and the committed model of any scene of the simulation as `$.get(Scene)` or `$.all(Scene)`, addressed by contract. Everything else — the entity rows, `id`, `interest`, `entity`, `every`, `keyframeEvery` and the limits — is unchanged.

```ts
const survey = ChartView.project(ReefLogic, {
  shared: $ => ({ amber: sets($.get(Pilot, $.roster[0])?.count) }),
  owner: ($, { member }) => ({ target: $.get(Pilot, member)?.target ?? "Starfish" }),
  entities: function*($) {
    for (const [member, { x, y }] of $.all(Pilot)) yield { id: member, value: { x, y } }
  },
  id: row => row.id,
  entity: row => row.value
})

const host = yield* SessionHost.host(Session.online(ReefLogic, { room }), {
  match: room, signature, authority: "reef", replication: survey
})
```

A host given `replication` serves **every** connection a projection. It sends no start packet with the checkpoint and no commits, so a peer is never handed the seed, the reef's own model, or another member's private one. `host.admit` and `Seat.serve` still seat a member and route its frames, and `host.serve(null, connection)` still serves a spectator.

A peer shows what arrives with `Session.replica(ChartView.scene, { room })`. `ChartView.scene` is a generated simulation scene whose model is the newest view received; the local tier fills it from the link, so an ordinary `Screen.scene` or `Canvas.scene` view draws it, `h.lerp` interpolates between the last two views, and `h.links.<name>` reports the room, the member and the link status as for `Session.online`. A child that asks for `seats: 0` is served as a spectator. Such a peer never simulates: `Session.replica` is the one session a tree cannot open locally.

[Lantern Reef](../../../../../../examples/replication/replication.ts) is the worked example, and [its test](../../../../../../test/scene-replica.test.ts) reads every packet of every connection of a whole match and asserts that none of them holds another member's private data.

## Choose a view

- `shared` carries match data. `owner` is optional and receives the confirmed recipient as `{ member, slot, player }`. The `player` field is the seat label. Supply its schema and projection together. A spectator has player ID `null`. The server skips `owner` for spectators, including on joins and full refreshes. Decide explicitly which entities a spectator may see.
- `entities(state, player)` can enumerate model rows, ECS results or nearby candidates from a spatial index. Give each row a stable string ID. Include a generation if an ID can be reused. The server constructs `interest` once per view and checks each candidate before calling `entity`. The second predicate argument tells you whether the previous published view included this ID.
- `Interest.radius` supports circles and spheres. A larger exit radius reduces churn at the boundary. `Interest.box` supports rectangles and 3D boxes. `Interest.regions(ids)` tests a region ID against a subscription. Apply team or permission checks on every update, including to previously visible IDs.
- Keep projections synchronous and explicit. The codecs check for unexpected fields, but a field deliberately included in `shared` or `entity` is visible to its recipients. Clients can retain anything previously sent. Never rely on hiding UI or removing an entity to revoke knowledge. Keep sensitive rules and content out of client bundles.

## Connect and render

Set `replication` on `ServerHost.open` or `ServerHost.start`. Keep assigning seats on the server. Pair `member.serve` with `Replica.player` and `server.spectate` with `Replica.spectator(standings, link)`. Use authenticated rooms when an identity must own a seat. A reconnect gets a new stream and full view. Create a new client for that connection.

Both scoped clients wait for the first snapshot. The player can use just the bound roster's `players`, `input`, `messages` codec, `hashInterval` and `signature`. Keep `yield* client.next` running to apply updates, acknowledge them and recover missing baselines. `client.latest` is immutable. `client.stats` counts full snapshots, deltas, resync requests and received UTF-8 bytes. Only a player can `send(tick, input, commands)`. Target a future tick within `maxPrediction` and account for network delay and the publication interval. Missing inputs follow the game's `predict` rule.

A replicated player receives projections without authoritative receipts. `send` returns no ticket. A change in a later view cannot prove that a particular request succeeded. The player numbers its commands above the host's cursor from its first full view, so a reconnect never reuses a command ID. The host applies each command at most once, at the packet's tick or at the earliest tick still open if that tick is already confirmed. `send` puts each command in one packet only and never sends it again, so the connection must deliver every packet.

Call `client.sample(fractionalTick)` on the render clock, which is what a page on the old runtime renders from. Sampling clamps to available history. The optional `interpolate` function blends continuously visible rows. Shared values, private values and membership follow the latest view immediately. Newly visible rows snap into place. Without an interpolator the client always returns its latest view.

## Delivery and limits

Each connection starts with a full snapshot identifying the game, contract version, match, player and stream. Bump `version` when changing the wire contract. Each delta references a snapshot that connection acknowledged. It carries changed or new rows, removed IDs and any changed shared or owner value. The server replaces unsent views when the writer falls behind. A lost baseline triggers a request for a fresh snapshot. Malformed edits fail atomically. A projection error closes the affected peer with `ReplicationFailure`.

| Option | Default | Applies to |
| --- | --- | --- |
| `every` | 1 confirmed tick | Publication interval after the immediate first view |
| `keyframeEvery` | 120 ticks | Periodic full refresh at the next publication |
| `history` | 32 views | Bounded history on each side of a connection |
| `maxEntities` | 10,000 | Visible rows per snapshot |
| `maxPacketBytes` | 1 MiB | Encoded view size on each side, in addition to transport limits |

Acknowledgements and refresh requests share a separate per-step budget of `Math.max(4, inputBudget)`. For custom transports, call `replication.open(match, player, accepted, generation)` and `Replica.receiver(standings, { player, match })` once per connection. For each new player connection, obtain `generation` with `yield* host.admit(player)` and `accepted` with `yield* host.accepted(player)`. A spectator uses zero for both. Send each defined `publisher.snapshot(confirmed)` result to `receiver.receive(packet)` and return its `reply` to `publisher.control`. A `false` result indicates a game input packet that still needs authenticated multiplayer validation.

Run `pnpm run test:replication` for touch controls, two players and a spectator over WebSockets. `pnpm run bench:replication` compares acknowledged deltas with full snapshots for 256 visible entities and checks every reconstructed view.
