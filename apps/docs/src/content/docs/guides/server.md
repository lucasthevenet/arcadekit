---
title: "Dedicated servers and transport"
topics: [server, transport]
---

`ServerHost.start` drives one fixed-roster `Multiplayer.define` game at its scene rate. The [Node example](../../../../../../examples/server-node.ts) assigns each accepted socket a player and runs `server.serve(player, link)` in its own Effect fiber. The [browser](../../../../../../examples/server-view.ts) sends inputs and consumes confirmed frames. The example uses `ws` on Node and the browser's native WebSocket. The published package has no dependency on `ws`.

Here is the same exchange in one scope with an in-memory transport.

```ts
import { Effect, Fiber } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Rally } from "./examples/server.ts"

const play = Effect.scoped(Effect.gen(function*() {
  const server = yield* ServerHost.start(Rally, {}, {
    match: "court-1", seed: 17, confirmationDelay: 2, sendCapacity: 16
  })
  const [local, remote] = yield* Transport.pair()
  const peer = yield* Effect.forkScoped(server.serve("coral", remote))
  const client = yield* Multiplayer.client(Rally, "coral", yield* local.receive)
  const first = yield* client.step({ input: { active: true, aim: -0.5, start: true } })
  yield* local.send(first.packet)
  yield* client.receive(yield* local.receive)
  const score = yield* client.read(s => s.confirmed.model.coral.score)
  yield* server.stop
  yield* Fiber.join(peer)
  return score
}))
```

## Own the clock and the connections

- Give each run a unique `match`. `ServerHost.start` uses the Effect clock and `Tick.driver` with the scene's `hz`. Set `maxSteps` and `backlog` to control catch-up. For a shared clock or deterministic tests, use `ServerHost.open` and `yield* server.advance` once per tick.
- `confirmationDelay` defaults to zero. With a delay of two, the first two steps predict and the third commits tick one. Keep the delay below `maxPrediction`. If the policy queue fills, manual advancement fails with `Game.PolicyBusy`. Retry the same effect. The automatic driver retries on its next wake. Neither path steps past the blocked confirmation.
- Bind the player ID on the server after authentication. `serve` rejects unknown or duplicate players with `PlayerUnavailable`. By default it sends one snapshot followed by every committed frame in order. Use [state replication](/guides/replication/) for filtered views. The peer owns its connection until shutdown, failure or interruption. Handle peer errors in the connection fiber. Missing players follow the game's `predict` rule.
- Use `server.read`, `server.frames`, `server.events` and `Replay.record(server)` as for a multiplayer host. Check `server.stats` for queue depths, accepted inputs, sent packets, overflows, policy stalls and dropped clock steps. Monitor `server.awaitExit` for simulation and policy failures. `server.stop` and scope exit release connections and the host.

## Bound network work

`Transport.Connection` has one reader (`yield* link.receive`), one writer (`yield* link.send(packet)`) and an idempotent `link.close`. Supply an ordered text transport with interruptible reads and writes. Wrap an accepted socket with `yield* Transport.webSocket(socket)` or dial with `yield* Transport.connect(url)`. Configure a payload limit at the WebSocket server as well, since the runtime assembles each message before the adapter sees it.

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
