---
title: "Servers, clients and transport"
topics: [server, client, transport]
---

`ServerHost.start` binds a roster and drives the simulation at its fixed rate. `ClientHost.join` opens an assigned connection and predicts ahead of the host. The [Node example](../../../../../../examples/server/server-node.ts) assigns each accepted socket a player and runs `member.serve(link)` in its own Effect fiber. The [browser](../../../../../../examples/server/server-view.ts) sends inputs and consumes confirmed frames. The example uses `ws` on Node and the browser's native WebSocket. The published package has no dependency on `ws`.

Here is the same exchange in one scope with an in-memory transport.

```ts
import { Effect } from "effect"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Rally, Serve } from "./examples/server/server.ts"

const play = Effect.scoped(Effect.gen(function*() {
  const online = Rally.definition
  const match = { match: "court-1", players: ["coral", "blue"] } as const
  const server = yield* ServerHost.start(online, {}, {
    ...match, seed: 17, confirmationDelay: 2, sendCapacity: 16
  })
  const connect = Effect.gen(function*() {
    const [local, remote] = yield* Transport.pair()
    const member = yield* server.claim({ player: "coral" })
    yield* Effect.forkScoped(member.serve(remote))
    return local
  })
  const client = yield* ClientHost.join(online, { ...match, player: "coral", connect }, {
    input: Effect.succeed({ active: true, aim: -0.5 })
  })
  const serve = yield* client.player.send(new Serve())
  return yield* serve.awaitConfirmed
}))
```

## Reserve seats before starting a match

`Seats.make` gives a lobby its own reservation scope. Authenticate the caller before claiming a seat. Keep the returned handle on the server. A public member ID cannot authorize a connection.

```ts
import { Effect } from "effect"
import { Seats, ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { online } from "./examples/players/arena.ts"

const lobby = Effect.scoped(Effect.gen(function*() {
  const seats = yield* Seats.make(["left", "right"])
  const alice = yield* seats.claim("left")
  const match = yield* ServerHost.start(online, { length: 40 }, { match: "heat-1", seats })
  const [client, connection] = yield* Transport.pair()
  yield* Effect.forkScoped(match.serve(alice, connection))
  return yield* client.receive
}))
```

A connection closing leaves the reservation intact. Reuse the handle with a fresh connection after a confirmed absence. Closing the claim scope releases the seat. A lobby can reuse its seats for another round after stopping the first host. For a reservation limited to one match, use `server.claim({ player, when })` to check admission against confirmed state inside the same critical section.

## Own the clock and the connections

- Give each run a unique `match`. `ServerHost.start` uses the Effect clock and `Tick.driver` with the scene's `hz`. Set `maxSteps` and `backlog` to control catch-up. For a shared clock or deterministic tests, use `ServerHost.open` and `yield* server.advance` once per tick.
- `confirmationDelay` defaults to zero. With a delay of two, the first two steps predict and the third commits tick one. Keep the delay below `maxPrediction`. If the policy queue fills, manual advancement fails with `Session.PolicyBusy`. Retry the same effect. The automatic driver retries on its next wake. Neither path steps past the blocked confirmation.
- Authenticate in application code and acquire a member with `yield* server.claim()`. The host starts vacant. Choose a specific slot with `{ player: "coral" }` or check a synchronous predicate on confirmed state with `{ when: s => s.tick < 900 }`. Reservation and validation are atomic. A failed claim reports `unknown`, `occupied`, `full` or `denied`.
- Keep the claim in the participant scope to allow reconnects. Only `member.serve(connection)` can attach that player. Its snapshot follows confirmed presence. A disconnect leaves the member reserved and absent. A reconnect crosses a confirmed absent tick. Closing the scope revokes the handle and frees the slot. The next occupant gets a fresh public ID. Spectators use a separate capacity.
- For a fixed match, claim the named slots before opening their connections. For drop-in play, acquire a claim on each new admission. With a manual host, advance the clock while the connection waits for its snapshot.
- Use `server.read`, `server.frames`, `server.events` and `Replay.record(server)` as for a multiplayer host. Check `server.stats` for queue depths, accepted inputs, sent packets, overflows, policy stalls and dropped clock steps. Monitor `server.awaitExit` for simulation and policy failures. `server.stop` and scope exit release connections and the host.

## Join from the client

Return a `ClientHost.Assignment` from a short-lived search. Include `match`, ordered `players`, the reserved `player` and a `connect` Effect that opens the authenticated connection. Call `ClientHost.join(definition, assignment, options)` after the search scope closes. It acquires the connection in the session scope and releases it on failure, interruption, stop or disconnect. The server assigns the seat. An assignment describes what the client expects.

`read` and `changes` select confirmed state on the joined handle. Read `client.prediction.read(s => s.predicted)` or subscribe to `client.prediction.changes` for rendering. Sampling failures appear on `awaitExit`. The client's environment includes services for connecting and sampling. Authority policies run exclusively on the host.

- The first packet on the connection must be the host snapshot, which `serve` sends. If it is not a valid snapshot, the join fails with `Multiplayer.InvalidPacket` and the connection closes.
- A fiber applies every confirmed frame as it arrives.
- On each fixed tick, the client predicts zero, one or two ticks to hold its [measured lead](/guides/multiplayer/#hold-a-measured-lead) and sends their packets. It runs `options.input` once per predicted tick. A skipped tick runs no sample and a doubled tick runs two, so an edge-triggered press is neither lost nor repeated. Without `input`, the client sends neutral controls.
- `client.player.send(message, { within })` returns a [ticket](/guides/multiplayer/#send-controls-every-tick-and-commands-once). The handle also has `read`, `changes`, `frames`, `events`, `checkpoint` and `lead`.
- Pass the server's `maxPrediction` to the client. The options also take `commandCapacity` and `eventCapacity`, plus `maxSteps` and `backlog` for the clock. For a shared render clock or a deterministic test, use `ClientHost.open(bound, player, connection, options)` and `yield* client.advance` once per fixed tick.

The client stops at its first failure. The failure can be a closed or failed connection, a frame that conflicts or falls outside the prediction window, a `Desync` or a failed tick. Every pending ticket then fails with `Session.Closed`, later sends fail with `Session.Closed`, and `client.awaitExit` fails with the original error. To recover, open a new connection and start a new `ClientHost` on it. `serve` sends that connection a fresh snapshot. `client.stop` and scope exit also stop the client and fail pending tickets with `Session.Closed`.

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
