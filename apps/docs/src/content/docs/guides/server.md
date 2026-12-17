---
title: "Servers, clients and transport"
topics: [server, client, transport]
---

`ServerHost.start` drives one fixed-roster `Multiplayer.define` game at its scene rate. `ClientHost.start` joins that game from the other end of a connection and predicts ahead of it. The [Node example](../../../../../../examples/server-node.ts) assigns each accepted socket a player and runs `server.serve(player, link)` in its own Effect fiber. The [browser](../../../../../../examples/server-view.ts) sends inputs and consumes confirmed frames. The example uses `ws` on Node and the browser's native WebSocket. The published package has no dependency on `ws`.

Here is the same exchange in one scope with an in-memory transport.

```ts
import { Effect } from "effect"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Rally } from "./examples/server.ts"

const play = Effect.scoped(Effect.gen(function*() {
  const server = yield* ServerHost.start(Rally, {}, {
    match: "court-1", seed: 17, confirmationDelay: 2, sendCapacity: 16
  })
  const [local, remote] = yield* Transport.pair()
  yield* Effect.forkScoped(server.serve("coral", remote))
  const client = yield* ClientHost.start(Rally, "coral", local, {
    input: Effect.succeed({ active: true, aim: -0.5, start: true })
  })
  yield* Effect.sleep("1 second")
  return yield* client.read(s => s.confirmed.model.playing)
}))
```

## Own the clock and the connections

- Give each run a unique `match`. `ServerHost.start` uses the Effect clock and `Tick.driver` with the scene's `hz`. Set `maxSteps` and `backlog` to control catch-up. For a shared clock or deterministic tests, use `ServerHost.open` and `yield* server.advance` once per tick.
- `confirmationDelay` defaults to zero. With a delay of two, the first two steps predict and the third commits tick one. Keep the delay below `maxPrediction`. If the policy queue fills, manual advancement fails with `Game.PolicyBusy`. Retry the same effect. The automatic driver retries on its next wake. Neither path steps past the blocked confirmation.
- Bind the player ID on the server after authentication. `serve` rejects unknown or duplicate players with `PlayerUnavailable`. By default it sends one snapshot followed by every committed frame in order. Use [state replication](/guides/replication/) for filtered views. The peer owns its connection until shutdown, failure or interruption. Handle peer errors in the connection fiber. Missing players follow the game's `predict` rule.
- Use `server.read`, `server.frames`, `server.events` and `Replay.record(server)` as for a multiplayer host. Check `server.stats` for queue depths, accepted inputs, sent packets, overflows, policy stalls and dropped clock steps. Monitor `server.awaitExit` for simulation and policy failures. `server.stop` and scope exit release connections and the host.

## Join from the client

`ClientHost.start(definition, player, connection, options)` from `arcadekit/client` is the client half of `ServerHost`. It owns the connection and closes it when the client ends.

- The first packet on the connection must be the host snapshot, which `serve` sends. If it is not a valid snapshot, the join fails with `Multiplayer.InvalidPacket` and the connection closes.
- A fiber applies every confirmed frame as it arrives.
- On each fixed tick, the client predicts zero, one or two ticks to hold its [measured lead](/guides/multiplayer/#hold-a-measured-lead) and sends their packets. It runs `options.input` once per predicted tick. A skipped tick runs no sample and a doubled tick runs two, so an edge-triggered press is neither lost nor repeated. Without `input`, the client sends neutral controls.
- `client.send(command, { within })` returns a [ticket](/guides/multiplayer/#send-controls-every-tick-and-commands-once). The handle also has `read`, `changes`, `frames`, `events`, `checkpoint` and `lead`.
- Pass the server's `maxPrediction` to the client. The options also take `commandCapacity` and `eventCapacity`, plus `maxSteps` and `backlog` for the clock. For a shared render clock or a deterministic test, use `ClientHost.open` and `yield* client.advance` once per fixed tick.

The client stops at its first failure. The failure can be a closed or failed connection, a frame that conflicts or falls outside the prediction window, a `Desync` or a failed tick. Every pending ticket then fails with `Game.Closed`, later sends fail with `Game.Closed`, and `client.awaitExit` fails with the original error. To recover, open a new connection and start a new `ClientHost` on it. `serve` sends that connection a fresh snapshot. `client.stop` and scope exit also stop the client and fail pending tickets with `Game.Closed`.

`ClientHost` does not count traffic. To measure it, wrap the connection with `Profiler.traffic()` before you pass it in, as shown in [measure a transport](/guides/profiling/#measure-a-transport).

## Bound network work

`Transport.Connection` has one reader (`yield* link.receive`), one writer (`yield* link.send(packet)`) and an idempotent `link.close`. Supply an ordered text transport with interruptible reads and writes. `serve` sends each frame once, so the server-to-client direction must not drop packets. Wrap an accepted socket with `yield* Transport.webSocket(socket)` or dial with `yield* Transport.connect(url)`. Configure a payload limit at the WebSocket server as well, since the runtime assembles each message before the adapter sees it.

| Limit | Default | When exceeded |
| --- | --- | --- |
| `inputBudget` | 32 packets per player per step | The sender disconnects. Duplicates and stale inputs count. |
| `sendCapacity` | 64 queued packets per peer in the default mode | The slow peer disconnects. Replication keeps just the newest unsent view. |
| `maxPacketBytes` | 1 MiB | Reject an oversized UTF-8 packet. Size this for the initial snapshot too. |
| `capacity` and `maxQueuedBytes` | 64 inbound packets and 2 MiB | The connection fails on either limit. |
| `maxBufferedBytes` and `drainTimeoutMs` | 2 MiB and 2 seconds | The WebSocket writer waits for buffer space, then fails if still full. |
| `openTimeoutMs` | 10 seconds | A pending WebSocket handshake closes. |

`Transport.Failure` reports a `reason` such as `"backpressure"` and the affected `direction` when applicable. Successful writes indicate local acceptance. The server's confirmed frame establishes the simulation outcome. Treat a broken stream as terminal. See [rooms and matchmaking](/guides/rooms/) for assigning authenticated players to a fixed roster and recovering a connection.

Run `pnpm run test:server` for offline touch controls and two Chromium clients playing through a Node WebSocket server. `pnpm run bench:server` times 1,000 two-player ticks including input, authority, broadcast and client reconciliation over in-memory links.
