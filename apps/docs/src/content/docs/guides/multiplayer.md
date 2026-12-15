---
title: "Multiplayer prediction and rollback"
topics: [multiplayer]
---

`Multiplayer.define` binds a fixed roster to a deterministic `Game.fromScene` game. Each player sends one complete control sample per tick and optional one-shot commands. The game decides how these become scene controls and actions. The [race](../../../../../../examples/multiplayer.ts) uses the authenticated player's slot to construct each `Dash`.

```ts
import { Effect, Schema } from "effect"
import { Game, Input } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Track } from "./examples/multiplayer.ts"

const race = Multiplayer.define(Game.fromScene(Track), {
  players: ["coral", "mint"],
  input: { move: Input.axis() },
  command: Schema.Literal("dash"),
  build: "track-1",
  batch: ({ players, order }) => ({
    input: { coral: players.coral.input.move, mint: players.mint.input.move },
    actions: order.flatMap(player => players[player].commands.map(() => new Dash({ player })))
  })
})

const round = Effect.scoped(Effect.gen(function*() {
  const host = yield* Multiplayer.host(race, {}, { match: "practice-1", seed: 17 })
  const snapshot = yield* host.snapshot
  const coral = yield* Multiplayer.client(race, "coral", snapshot)
  const mint = yield* Multiplayer.client(race, "mint", snapshot)

  const a = yield* coral.step({ input: { move: 1 } })
  const b = yield* mint.step({ commands: ["dash"] })
  yield* host.receive("coral", a.packet)
  yield* host.step() // Predict Mint's missing controls.
  const late = yield* host.receive("mint", b.packet)
  const frame = yield* host.confirm()
  yield* coral.receive(frame)
  yield* mint.receive(frame)
  return { rollback: late.rollback, model: yield* coral.read(s => s.confirmed.model) }
}))
```

## Drive the two clocks

1. Start the host with a unique match ID. Give each client a trusted `host.snapshot` and its assigned player ID. The snapshot includes the last confirmed checkpoint and the prior controls for prediction.
2. On each client tick, call `client.step({ input, commands })`. Render `result.frame.state` immediately and send `result.packet` to the host. Read `s.predicted` again after corrections. Keep one fixed-tick driver per session.
3. Call `host.receive(player, packet)` with the identity assigned by your connection. Packets can arrive before or after `host.step()`. The host buffers future inputs. A changed past input replaces the unconfirmed suffix starting at that tick. A matching input pins the value in case an earlier tick changes later.
4. Call `host.confirm()` once per tick you want to finalize, oldest first. Broadcast each returned string to every client, including the sender. Confirm immediately for the lowest latency or keep a few ticks open for late inputs. A confirmed tick is final.
5. Call `client.receive(frame)` for each authority packet. Clients buffer gaps, validate the contiguous prefix and replay the affected predictions with the original local inputs. `update.rollback` holds the inclusive `from` and `through` ticks when work was repeated. The update tag is `Applied`, `Buffered`, `Duplicate` or `Stale`.

Missing players hold their last controls, initially neutral. Override `predict({ player, previous, tick })` to return a partial control sample, for example `predict: () => ({})` for neutral input. Commands never repeat automatically. Use an Effect Schema with a synchronous JSON encoding for commands. Keep `predict` and `batch` pure, and use `order` for deterministic action ordering.

## Read state and handle corrections

| API | Behavior |
| --- | --- |
| `session.read(select)` and `session.changes(select)` | Observe `predicted`, `confirmed`, the latest tick's `missing` players, `rollbacks` and `lastRollback`. State streams coalesce changes. |
| `session.frames` and `session.events` | Receive final frames with receipts or individual confirmed facts in order. The default subscriber capacity is 256 items. A slow subscriber fails with `Game.Lagged`. |
| `session.checkpoint`, `Replay.record(session)` and `Inspector.mount(session)` | Operate on confirmed state. Preview a speculative state with `session.read(s => s.predicted)`. |
| `host.snapshot` | Produce a join or reconnect packet. A reconnect starts a fresh client from the latest confirmation and discards old speculation. |
| `session.stop` and `session.awaitExit` | Release the session or observe shutdown and policy failures. Closing the scope also stops the session. |

Only the host runs authority policies, once per confirmed fact. If its policy queue is full, `host.confirm()` fails with `Game.PolicyBusy` and leaves the frame available to retry. No loader or policy runs during resimulation. A failed simulation reports `Game.TickFailed` and preserves the previous timeline. Keep the Rapier scope alive for physics rewinds.

## Transport and recovery

- The packets are JSON strings. [ServerHost and Transport](/guides/server/) provide fixed-rate hosting and ordered delivery. You can also drive both clocks yourself. Authenticate senders and validate game-specific permissions in your rules. Treat snapshots and authority frames as trusted server data. Input packets are capped at 65,536 characters. Enforce transport limits before buffering data.
- Use `maxPrediction` (default 12) on both sides to bound the number of speculative ticks and the future packet window. At `WindowExceeded`, stop advancing and fill missing confirmations. Identical retransmissions are safe. A conflicting unconfirmed packet for one slot returns `Conflict`. Inputs for finalized ticks are stale.
- The host sends a state fingerprint every `hashInterval` ticks (default 30). The client checks it before committing the received batch. A `Desync` includes the tick and both fingerprints. Request a fresh snapshot and replace the client if a gap cannot be filled or state diverges. Fingerprints detect drift and provide no authentication. Bump `build` for rule, codec or content changes.
- A session covers one simulation scene, including its ECS world, random state and prepared data. Handle loading, menus and scene changes outside the rollback window. Start a new match for a roster or scene change.

Run `pnpm run test:multiplayer` for a Node host and two isolated Chromium clients exchanging delayed, duplicated and reordered frames over HTTP.
