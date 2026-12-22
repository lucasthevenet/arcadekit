---
title: "Multiplayer prediction and rollback"
topics: [multiplayer]
---

Pass one scene to `Multiplayer.define`. A local parent can keep menus, practice and matchmaking active while the replicated child joins a match, as in [Rally](/guides/game/). Supply any required initial data with `Scene.withPrepared`. A replicated scene cannot acquire live preparation hooks. The authority assigns player IDs to ordered seats for each match. Use sampled controls for movement and declare one-shot requests on the scene with `Message.player`. The [race](../../../../../../examples/multiplayer/multiplayer.ts) uses the authenticated seat to decide which car can dash.

```ts
import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Track, Dash } from "./examples/multiplayer/multiplayer.ts"

const online = Multiplayer.define(Track, { maxPlayers: 2 })

const run = Effect.scoped(Effect.gen(function*() {
  const race = Multiplayer.bind(online, ["coral", "mint"])
  const host = yield* Multiplayer.host(race, {}, { match: "practice-1", seed: 17 })
  const coral = yield* Multiplayer.client(race, "coral", yield* host.snapshot("coral"))
  const mint = yield* Multiplayer.client(race, "mint", yield* host.snapshot("mint"))
  const ticket = yield* coral.player.send(new Dash(), { within: 6 })
  yield* host.receive("coral", (yield* coral.step({ move: 1 })).packet)
  yield* host.receive("mint", (yield* mint.step()).packet)
  yield* host.step()
  const frame = yield* host.confirm()
  yield* coral.receive(frame)
  yield* mint.receive(frame)
  return yield* ticket.awaitConfirmed
}))
```

## Define the rules

- `maxPlayers` is the capacity. Use `ServerHost.start(online, props, { match, players })` or `Multiplayer.bind(online, labels)` for unique, nonempty slot labels. `Multiplayer.bind(online)` allocates every slot with decimal labels. Slot order stays fixed. Read public membership and presence from `$.players`. A reserved slot can have a member while absent.
- Declare one player's input on the scene. Read controls with `$.inputOf(id)` for a member or `$.players[slot].input` for a specific seat. The optional `predict({ previous, player, tick })` fills missing samples and defaults to holding previous values. It runs again during rewinds and must be pure.
- `Message.player` supplies the network codec from the scene registry. The decision gets `player.slot` separately from the payload. Keep authority-only requests on `Message.make`. Resolve requests in seat order and then send order.
- Set `build` when rules or content change. The definition signature covers the scene version, tick rate, capacity, encoded player message schemas, input layout, hash interval and build. Binding adds the ordered slot labels to the wire signature. Restore also checks the scene version of each child in the checkpoint. Wire version 7 validates the roster, seat and prediction limit on admission and carries confirmed membership changes.
- Only the host acquires policy services. A full simulation client can see the state needed to replay it. Use [replication](/guides/replication/) for private state.

## Send controls every tick and commands once

| Channel | Send with | Delivery |
| --- | --- | --- |
| Controls | `client.step(input)` | One complete sample per tick, in that tick's packet only. The host predicts a late or lost sample and corrects the tick if the sample arrives before confirmation. |
| Commands | `client.player.send(message, { within })` | Every input packet carries the command until a confirmed frame contains it or its deadline passes. The host applies each command ID at most once. A ticket reports the outcome. |

`send` queues the command and returns a `Multiplayer.Ticket`. The next `client.step` predicts the command at that tick. Read the following fields on the ticket.

- `id` identifies the request within one seat generation. The snapshot supplies the floor for accepted IDs. Unaccepted IDs may recur after a reconnect under a different generation.
- `awaitConfirmed` succeeds with the receipt from the confirmed frame. The receipt identifies the tick, sender and submitted message. Read gameplay outcomes from confirmed events. It fails with `Multiplayer.Expired` when the deadline passes first, and with `Session.Closed` when the session stops. A ticket settles once.

The authority identifies a request by match, seat, join generation and sequence. A reconnect rotates that seat's generation. A delayed request from a previous connection cannot submit new work or settle a fresh ticket. The authority can still commit previously accepted work. Never resubmit it automatically on reconnect. The host respects send order across gaps and reconnects. A late request targets the earliest available open tick. If a retry overtakes an earlier packet and crosses a deadline, the host places that message and its predecessors within their remaining legal ticks. Sampled controls stay on the packet tick. A request expires when no legal tick remains. Resent, duplicated and reordered packets never apply a command twice, and neither do rollbacks on either side. When a confirmed frame passes the client's predicted tick without the command, the client moves the command to the next open tick and simulates the tail again.

`within` sets a deadline in ticks, counted from the first tick that predicts the command. With `within: 2`, a command first predicted at tick 5 can apply at tick 5 or 6. The host drops it after that. `Expired.tick` names the last tick that the command could have used. Pass a positive whole number, or `send` dies with a `RangeError`. Without `within`, a command waits until it applies or the session stops.

Use `within` when a late command must not apply. `Effect.timeout` on `awaitConfirmed` only stops your fiber from waiting. The command keeps riding later packets and can still apply after the timeout.

A client holds up to `commandCapacity` unconfirmed commands, 32 by default. At the limit, `send` fails with `Session.InputFull`. `send` fails with `Multiplayer.InvalidPacket` when the command does not encode, or when the unconfirmed commands would no longer fit in one 65,536-character input packet.

## Drive the two clocks

[`ClientHost` and `ServerHost`](/guides/server/) run these steps over a connection on each side. Use these steps when driving both clocks manually.

1. Start the host with a unique match ID. Give each client a fresh `yield* host.snapshot(player)` with its assigned seat, generation, last confirmed checkpoint, previous controls and accepted sequence. Use `yield* host.snapshot()` for a spectator.
2. On each client tick, call `client.step(input)`. Render `result.frame.state` immediately and send `result.packet` to the host. Hold the [measured lead](#hold-a-measured-lead) between the predicted and confirmed ticks. Read `s.predicted` again after corrections. Keep one fixed-tick driver per session.
3. Call `host.receive(player, packet)` with the identity assigned by your connection. Packets can arrive before or after `host.step()`. The host buffers future inputs. A changed past input replaces the unconfirmed suffix starting at that tick. A matching input pins the value in case an earlier tick changes later.
4. Call `host.confirm()` once per tick you want to finalize, oldest first. Broadcast each returned string to every client, including the sender. Confirm immediately for the lowest latency or keep a few ticks open for late inputs. A confirmed tick is final.
5. Call `client.receive(frame)` for each authority packet. Clients buffer gaps, validate the contiguous prefix and replay the affected predictions with the original local inputs. `update.rollback` holds the inclusive `from` and `through` ticks when work was repeated. The update tag is `Applied`, `Buffered`, `Duplicate` or `Stale`. A ticket settles when the client commits the frame that holds its command or passes its deadline.

## Hold a measured lead

An input arrives in time only if the client predicts its tick before the host confirms that tick. The client therefore runs ahead of its confirmed tick by about one round trip, counted in ticks. `yield* client.lead` returns that distance.

Each confirmed frame carries `heard`, the newest input tick that the host had from each player when it confirmed the frame. Stale packets count. For each tick that it predicts, the client records its own confirmed tick at that moment. When a frame for tick `F` reports a higher `heard` for this player than any earlier frame, the client looks up the exact input tick acknowledged by that frame and discards superseded samples. If the client predicted that tick while its confirmed tick was `K`, it samples a round trip of `F - K` ticks. A lead of `F - K` would have landed that input just in time.

The lead is `min(maxPrediction, worst + 2)`. `worst` is the longest round trip sampled in the last `2 * hz` confirmed ticks, which is two seconds of play. The two extra ticks are margin.

- **At startup** the client has no sample, so the lead is 2. Inputs sent before the first sample can reach the host late. The host predicts them, and their commands still apply once at the earliest open tick. The lead rises when a frame first reports hearing this player.
- **During a stall** the client sends nothing, for example while its render loop is paused. The host has nothing new to hear, so the client takes no sample and the lead keeps its last value. An old sample expires only when a newer one arrives.
- **When the link improves**, the long round trips leave the two-second window and the lead falls.

`ClientHost` reads the lead once per fixed tick. It predicts two ticks when the client is more than two ticks short of the lead, none when the client is past the lead and one otherwise. It never predicts past `maxPrediction`. After a stall it catches up two ticks at a time, so it sends at most two packets per fixed tick. When confirmations stop arriving, prediction pauses at the smaller of the lead plus one tick and the window limit. Apply the same rule in a manual driver.

## When the connection exceeds the prediction window

The lead never exceeds `maxPrediction`. When a round trip takes `maxPrediction` ticks or more, the client cannot predict far enough ahead to land its inputs in time. The client never predicts past the window, so it keeps running. The following changes become visible to players.

- Inputs reach the host after their ticks are confirmed. The host ignores stale input and predicts the player with `predict`. By default the player holds the last controls that the host applied.
- The client rolls back to each confirmed frame, so the player's own movement snaps to the host's prediction.
- Commands still apply once, at the earliest open tick, later than the player sent them.
- A command sent with `within` fails with `Expired` once its deadline passes.

To give the player more room, raise `maxPrediction` on the host and on every client. Keep the values equal. A mismatched prediction window fails the initial handshake. A larger window also lets one correction replay more ticks.

## Read state and handle corrections

On a `ClientHost.join` handle, `read` and `changes` select the confirmed scene state just like local sessions. Use `client.prediction.read(s => s.predicted)` for speculative rendering. The table describes the lower-level `Multiplayer` peers.


| API | Behavior |
| --- | --- |
| `session.read(select)` and `session.changes(select)` | Observe `predicted`, `confirmed`, the latest tick's `missing` players, `rollbacks` and `lastRollback`. State streams coalesce changes. |
| `session.frames` and `session.events` | Receive final frames with receipts or individual confirmed facts in order. The default subscriber capacity is 256 items. A slow subscriber fails with `Session.Lagged`. |
| `session.checkpoint`, `Replay.record(session)` and `Inspector.mount(session)` | Operate on confirmed state. Preview a speculative state with `session.read(s => s.predicted)`. |
| `host.snapshot(player)` | Produce a join or reconnect packet. A reconnect starts a fresh client from the latest confirmation and discards old speculation. |
| `host.accepted(player)` | Read the highest command ID accepted from that player, including commands that are not confirmed yet. |
| `session.stop` and `session.awaitExit` | Release the session or observe shutdown and policy failures. Closing the scope also stops the session and fails pending tickets with `Session.Closed`. |

Only the host runs authority policies, once per confirmed fact. If its policy queue is full, `host.confirm()` fails with `Session.PolicyBusy` and leaves the frame available to retry. No loader or policy runs during resimulation. A failed simulation reports `Session.TickFailed` and preserves the previous timeline. Keep the Rapier scope alive for physics rewinds.

## Transport and recovery

- The packets are JSON strings. [`ClientHost` and `ServerHost`](/guides/server/) own one connection on each side. Authenticate senders and validate game-specific permissions in your rules. Treat snapshots and authority frames as trusted server data. Input packets are capped at 65,536 characters. Enforce transport limits before buffering data.
- The two directions need different transports. Input packets from client to host can be lost, duplicated or reordered. The host predicts missing controls, and every packet carries the unconfirmed commands again. Confirmed frames from host to client need an ordered, reliable transport. The client buffers early frames and ignores duplicates, but nothing sends a lost frame again. The client confirms nothing past the gap. Request a fresh snapshot and replace the client.
- Use the same `maxPrediction` on both sides, 12 by default. It bounds the number of speculative ticks and the future packet window. At `WindowExceeded`, stop advancing and fill missing confirmations. Identical retransmissions are safe. A conflicting unconfirmed input for one tick returns `Conflict`. An input for a finalized tick is stale, but the host still accepts any new commands in its packet.
- The host sends a state fingerprint every `hashInterval` ticks, 30 by default. The client checks it before committing the received frames. A `Desync` includes the tick and both fingerprints. Request a fresh snapshot and replace the client if a gap cannot be filled or state diverges. Fingerprints detect drift and provide no authentication.
- A match can predict a whole scene tree, including timers and ECS worlds. The authority starts subscriptions, command requests, resources and policies only for confirmed instances. Supply initialization data before entering the simulation. Keep asynchronous loaders, independent connections and command replies outside the rollback window. Start a new match to change capacity or the root scene. Membership can change during play.

Run `pnpm run test:multiplayer` for a Node host and two isolated Chromium clients exchanging delayed, duplicated and reordered frames over HTTP.

### Share an ordered connection

Use dedicated connections by default. If both protocols use one server, call `Transport.multiplex` on both ends before handing either endpoint to a host.

```ts
import { Transport } from "arcadekit/transport"

const socket = yield* Transport.connect(url)
const { game, social } = yield* Transport.multiplex(socket, ["game", "social"])
```

Pass `game` to the rollback host and `social` to the application. The ordered names must match. The version 1 handshake allows 4 KiB and five seconds. A successful send accepts a packet into the local queue. The writer takes one packet per active route in rotation. Each route has a reserved close signal. The physical connection still shares one ordered byte stream.

Each direction allows 1 MiB of UTF-8 per framed packet, 64 pending packets or 2 MiB per route, and 256 packets or 8 MiB total. The underlying connection can impose tighter limits. Route overflow closes that route with `backpressure`. A malformed frame or physical failure ends the split. Closing a route is permanent. Use a fresh connection for a later match. Releasing the parent scope closes every endpoint.

### Keep private notices outside gameplay

The [social example](../../../../../../examples/social/social.ts) uses one Effect RPC group for a post request and an inbox stream. The [socket adapter](../../../../../../examples/social/socket.ts) uses JSON on both endpoints. The [party service](../../../../../../examples/social/party.ts) takes the author from an authenticated admission and checks membership before delivery. Run the panel in a separate unrecorded local session. Every rollback peer has the gameplay state, and recording even a local panel can capture its model, commands and messages.

## Membership changes

Register `Player.RosterChanged` in `messages` for a single update before due timers when membership or presence changes. Read slots from `$.players` and stable member IDs from `$.roster.members`. Store a [player ID](/guides/game/#read-controls-by-player-id) in your model to associate game state with an admission. Each entry in `changes` gives the slot and its previous and current public status. Keep per-member progress on a disconnect. Reset it when the member ID changes. Initialization and restore install the roster without synthesizing a join. The simulation derives this notification again during replay.

`Player.Id` is a branded string schema. Use `$.player.member` in a player message handler or `reservation.id` on the server. Fixed and local rosters use decimal slot numbers as IDs. If you supply your own roster, use `Player.Id.make(value)` and issue a fresh ID for each new admission. The wire and checkpoint representation stays a string.

The [64-player round](../../../../../../examples/players/round.ts) starts a 30-second timer when 40 members are in the match. More arrivals keep the deadline, and a drop below 40 cancels it. Eligibility lives in each entrant, a scene keyed by `Player.Id`: an entrant is eligible once it has heard `RoundStarted`, so a member admitted after the launch, or handed to somebody else, sits the round out. A kernel scene sees a roster change at the commit that follows it, so the round reads the roster of the tick before.
