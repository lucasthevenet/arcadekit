---
title: "Servers, clients and transport"
topics: [server, client, transport]
---

`SessionHost.host` runs a kernel session as the authority and `SessionHost.join` joins one. The host hands out seats: `admit` holds a member of the match for as long as its scope lives, `Seat.serve` attaches an authenticated link to it, and `SessionHost.pace` advances the match at its own rate. The [Node example](../../../../../../examples/server/server-node.ts) admits a member for each accepted socket, tells the page which member it plays, and serves the link; the [browser](../../../../../../examples/server/server-view.ts) names the same room in `Session.online` and the tree joins it. The example uses `ws` on Node and the browser's native WebSocket. The published package has no dependency on `ws`.

A client takes the match id from the room its tree asked for, so both ends must name the room the same way. The `signature` is what tells two builds apart.

Here is the same exchange in one scope with an in-memory transport.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CourtLogic, room } from "./examples/server/server.ts"

const wire = { match: room, signature: "rally-bay/1", maxPlayers: 2, dt: 1 / 30 }
const play = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(CourtLogic, { room, seats: 1 }), {
    ...wire, authority: "bay", confirmationDelay: 2
  })
  const seat = yield* host.admit()
  const [local, remote] = yield* Transport.pair()
  yield* seat.serve(remote)
  const client = yield* SessionHost.join(CourtLogic, local, { ...wire, player: seat.player })
  yield* client.advance()
  yield* host.advance()
  return yield* client.settle
}))
```

A page does none of this by hand: its tree selects `Session.online` and a `Session.Transport` layer answers with the
connection and the member the room gave it.

The rest of this guide is `ServerHost` and `ClientHost`, which host a scene on the old runtime. Phase 6 of
`design/rendering-api/PLAN.md` removes them.

## Hold a member before the first link arrives

`host.admit` gives a lobby one member of the match for as long as the scope lives. Authenticate the caller before you admit it. Keep the `Seat` on the server: a public member id alone attaches no connection.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ArenaLogic } from "./examples/players/arena.ts"

const lobby = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(ArenaLogic, { room: "heat-1", seats: 2, props: { length: 40 } }), {
    match: "heat-1", signature: "relay/1", authority: "relay", dt: 1 / 30
  })
  yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(host)))
  const alice = yield* host.admit({ player: "0" })
  const [client, connection] = yield* Transport.pair()
  yield* alice.serve(connection)
  return yield* client.receive
}))
```

A link closing leaves the seat intact, and serving a new connection on the same seat is a reconnect. Closing the seat's scope releases the member: one of the match's own stays in the roster and plays neutral, and one admitted beyond them leaves the roster at the next tick. For a seat limited to a match that has not started, pass `when` to check the confirmed state as the seat is handed out.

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
