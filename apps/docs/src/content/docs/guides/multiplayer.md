---
title: "Multiplayer prediction and rollback"
topics: [multiplayer]
---

`Multiplayer.define` binds a fixed roster to a deterministic `Game.fromScene` game. Each player has two channels to the authority. Sampled controls go out once per tick, and the host predicts them when they arrive late. Commands are one-shot requests, such as a pause or a dash, that the host applies at most once and answers with a receipt. The [race](../../../../../../examples/multiplayer.ts) maps each stick to a car's speed and each `"dash"` command to a `Dash` for its sender.

```ts
import { Effect, Schema } from "effect"
import { Game, Input } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Track } from "./examples/multiplayer.ts"

const race = Multiplayer.define(Game.fromScene(Track), {
  players: ["coral", "mint"],
  input: { move: Input.axis() },
  build: "track-1",
  controls: ({ players }) => ({ coral: players.coral.move, mint: players.mint.move }),
  command: Schema.Literal("dash"),
  intent: ({ player }) => new Dash({ player })
})

const round = Effect.scoped(Effect.gen(function*() {
  const host = yield* Multiplayer.host(race, {}, { match: "practice-1", seed: 17 })
  const snapshot = yield* host.snapshot
  const coral = yield* Multiplayer.client(race, "coral", snapshot)
  const mint = yield* Multiplayer.client(race, "mint", snapshot)

  const dash = yield* mint.send("dash")
  const a = yield* coral.step({ move: 1 })
  const b = yield* mint.step()
  yield* host.receive("coral", a.packet)
  yield* host.step() // Predict Mint's missing controls.
  const late = yield* host.receive("mint", b.packet)
  const frame = yield* host.confirm()
  yield* coral.receive(frame)
  yield* mint.receive(frame)
  const receipt = yield* dash.awaitConfirmed // Accepted, with the Dashed event
  return { rollback: late.rollback, receipt, model: yield* coral.read(s => s.confirmed.model) }
}))
```

## Define the rules

- `players` fixes the roster and its order on the wire. `input` is the control layout that each player samples.
- `controls({ tick, state, order, players })` maps every player's sampled controls to the scene's controls. It runs again whenever a past prediction changes, so keep it pure. It defaults to no controls.
- `command` is an Effect Schema with a synchronous JSON encoding. Always give `intent` with it. `define` throws a `TypeError` when one of the two is missing.
- `intent({ tick, state, player, command })` returns the one scene action that a command stands for. `player` is the sender that the connection authenticated, so a client cannot act for another seat. `intent` returns an action for every command. To refuse a command, return an action that the scene rejects in `decide`, as the race does with a `Dash` that is still cooling down.
- Each tick applies its commands in roster order, then in send order. Receipt `i` of a confirmed frame belongs to the tick's command `i`. A ticket reads its receipt at that index.
- `predict({ player, previous, tick })` fills in missing controls. By default a missing player holds the previous controls, initially neutral. Return a partial control sample, for example `predict: () => ({})` for neutral input.
- Bump `build` for rule, codec or content changes. `hashInterval` sets how often the host sends a state fingerprint.

## Send controls every tick and commands once

| Channel | Send with | Delivery |
| --- | --- | --- |
| Controls | `client.step(input)` | One complete sample per tick, in that tick's packet only. The host predicts a late or lost sample and corrects the tick if the sample arrives before confirmation. |
| Commands | `client.send(command, { within })` | Every input packet carries the command until a confirmed frame contains it or its deadline passes. The host applies each command ID at most once. A ticket reports the outcome. |

`send` queues the command and returns a `Multiplayer.Ticket`. The next `client.step` predicts the command at that tick. The ticket has two fields:

- `id` is stable for the match. A client numbers its commands above the host's cursor in its snapshot, so a client that rejoins never reuses an ID.
- `awaitConfirmed` succeeds with the receipt from the confirmed frame. The receipt is `Accepted` with its events, or `Rejected` with the typed reason. It fails with `Multiplayer.Expired` when the deadline passes first, and with `Game.Closed` when the session stops. A ticket settles once.

The host ignores a command ID that it has already accepted from that player. A new command applies at its packet's tick. If the host has already confirmed that tick, the command applies at the earliest tick still open. Resent, duplicated and reordered packets never apply a command twice, and neither do rollbacks on either side. When a confirmed frame passes the client's predicted tick without the command, the client moves the command to the next open tick and simulates the tail again.

`within` sets a deadline in ticks, counted from the first tick that predicts the command. With `within: 2`, a command first predicted at tick 5 can apply at tick 5 or 6. The host drops it after that. `Expired.tick` names the last tick that the command could have used. Pass a positive whole number, or `send` dies with a `RangeError`. Without `within`, a command waits until it applies or the session stops.

Use `within` when a late command must not apply. `Effect.timeout` on `awaitConfirmed` only stops your fiber from waiting. The command keeps riding later packets and can still apply after the timeout.

A client holds up to `commandCapacity` unconfirmed commands, 32 by default. At the limit, `send` fails with `Game.InputFull`. `send` fails with `Multiplayer.InvalidPacket` when the command does not encode, or when the unconfirmed commands would no longer fit in one 65,536-character input packet.

## Drive the two clocks

[`ClientHost` and `ServerHost`](/guides/server/) run these steps over a connection on each side. To drive both clocks yourself:

1. Start the host with a unique match ID. Give each client a trusted `host.snapshot` and its assigned player ID. The snapshot includes the last confirmed checkpoint, the prior controls for prediction and each player's command cursor.
2. On each client tick, call `client.step(input)`. Render `result.frame.state` immediately and send `result.packet` to the host. Hold the [measured lead](#hold-a-measured-lead) between the predicted and confirmed ticks. Read `s.predicted` again after corrections. Keep one fixed-tick driver per session.
3. Call `host.receive(player, packet)` with the identity assigned by your connection. Packets can arrive before or after `host.step()`. The host buffers future inputs. A changed past input replaces the unconfirmed suffix starting at that tick. A matching input pins the value in case an earlier tick changes later.
4. Call `host.confirm()` once per tick you want to finalize, oldest first. Broadcast each returned string to every client, including the sender. Confirm immediately for the lowest latency or keep a few ticks open for late inputs. A confirmed tick is final.
5. Call `client.receive(frame)` for each authority packet. Clients buffer gaps, validate the contiguous prefix and replay the affected predictions with the original local inputs. `update.rollback` holds the inclusive `from` and `through` ticks when work was repeated. The update tag is `Applied`, `Buffered`, `Duplicate` or `Stale`. A ticket settles when the client commits the frame that holds its command or passes its deadline.

## Hold a measured lead

An input arrives in time only if the client predicts its tick before the host confirms that tick. The client therefore runs ahead of its confirmed tick by about one round trip, counted in ticks. `yield* client.lead` returns that distance.

Each confirmed frame carries `heard`, the newest input tick that the host had from each player when it confirmed the frame. Stale packets count. For each tick that it predicts, the client records its own confirmed tick at that moment. When a frame for tick `F` reports a higher `heard` for this player than any earlier frame, the client looks up the oldest newly heard tick. If the client predicted that tick while its confirmed tick was `K`, it samples a round trip of `F - K` ticks. A lead of `F - K` would have landed that input just in time.

The lead is `min(maxPrediction, worst + 2)`. `worst` is the longest round trip sampled in the last `2 * hz` confirmed ticks, which is two seconds of play. The two extra ticks are margin.

- **At startup** the client has no sample, so the lead is 2. Inputs sent before the first sample can reach the host late. The host predicts them, and their commands still apply once at the earliest open tick. The lead rises when a frame first reports hearing this player.
- **During a stall** the client sends nothing, for example while its render loop is paused. The host has nothing new to hear, so the client takes no sample and the lead keeps its last value. An old sample expires only when a newer one arrives.
- **When the link improves**, the long round trips leave the two-second window and the lead falls.

`ClientHost` reads the lead once per fixed tick. It predicts two ticks when the client is more than two ticks short of the lead, none when the client is past the lead and one otherwise. It never predicts past `maxPrediction`. After a stall it catches up two ticks at a time, so it sends at most two packets per fixed tick. When confirmations stop arriving, it stops one tick past the lead. Apply the same rule in a manual driver.

## When the connection exceeds the prediction window

The lead never exceeds `maxPrediction`. When a round trip takes `maxPrediction` ticks or more, the client cannot predict far enough ahead to land its inputs in time. The client never predicts past the window, so it keeps running. The player sees these effects:

- Inputs reach the host after their ticks are confirmed. The host ignores stale input and predicts the player with `predict`. By default the player holds the last controls that the host applied.
- The client rolls back to each confirmed frame, so the player's own movement snaps to the host's prediction.
- Commands still apply once, at the earliest open tick, later than the player sent them.
- A command sent with `within` fails with `Expired` once its deadline passes.

To give the player more room, raise `maxPrediction` on the host and on every client. Keep the values equal. A client with a larger window can send input for a tick beyond the host's window. `host.receive` then fails with `WindowExceeded`, and `ServerHost` disconnects that player. A larger window also lets one correction replay more ticks.

## Read state and handle corrections

| API | Behavior |
| --- | --- |
| `session.read(select)` and `session.changes(select)` | Observe `predicted`, `confirmed`, the latest tick's `missing` players, `rollbacks` and `lastRollback`. State streams coalesce changes. |
| `session.frames` and `session.events` | Receive final frames with receipts or individual confirmed facts in order. The default subscriber capacity is 256 items. A slow subscriber fails with `Game.Lagged`. |
| `session.checkpoint`, `Replay.record(session)` and `Inspector.mount(session)` | Operate on confirmed state. Preview a speculative state with `session.read(s => s.predicted)`. |
| `host.snapshot` | Produce a join or reconnect packet. A reconnect starts a fresh client from the latest confirmation and discards old speculation. |
| `host.accepted(player)` | Read the highest command ID accepted from that player, including commands that are not confirmed yet. |
| `session.stop` and `session.awaitExit` | Release the session or observe shutdown and policy failures. Closing the scope also stops the session and fails pending tickets with `Game.Closed`. |

Only the host runs authority policies, once per confirmed fact. If its policy queue is full, `host.confirm()` fails with `Game.PolicyBusy` and leaves the frame available to retry. No loader or policy runs during resimulation. A failed simulation reports `Game.TickFailed` and preserves the previous timeline. Keep the Rapier scope alive for physics rewinds.

## Transport and recovery

- The packets are JSON strings. [`ClientHost` and `ServerHost`](/guides/server/) own one connection on each side. Authenticate senders and validate game-specific permissions in your rules. Treat snapshots and authority frames as trusted server data. Input packets are capped at 65,536 characters. Enforce transport limits before buffering data.
- The two directions need different transports. Input packets from client to host can be lost, duplicated or reordered. The host predicts missing controls, and every packet carries the unconfirmed commands again. Confirmed frames from host to client need an ordered, reliable transport. The client buffers early frames and ignores duplicates, but nothing sends a lost frame again. The client confirms nothing past the gap. Request a fresh snapshot and replace the client.
- Use the same `maxPrediction` on both sides, 12 by default. It bounds the number of speculative ticks and the future packet window. At `WindowExceeded`, stop advancing and fill missing confirmations. Identical retransmissions are safe. A conflicting unconfirmed input for one tick returns `Conflict`. An input for a finalized tick is stale, but the host still accepts any new commands in its packet.
- The host sends a state fingerprint every `hashInterval` ticks, 30 by default. The client checks it before committing the received frames. A `Desync` includes the tick and both fingerprints. Request a fresh snapshot and replace the client if a gap cannot be filled or state diverges. Fingerprints detect drift and provide no authentication.
- A session covers one simulation scene, including its ECS world, random state and prepared data. Handle loading, menus and scene changes outside the rollback window. Start a new match for a roster or scene change.

Run `pnpm run test:multiplayer` for a Node host and two isolated Chromium clients exchanging delayed, duplicated and reordered frames over HTTP.
