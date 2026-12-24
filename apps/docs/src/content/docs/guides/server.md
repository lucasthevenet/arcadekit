---
title: "Servers, clients and transport"
topics: [server, transport]
---

`SessionHost.host` runs a session as the authority and `SessionHost.join` joins one. The host hands out seats: `admit` holds a member of the match for as long as its scope lives, `Seat.serve` attaches an authenticated link to it, and `SessionHost.pace` advances the match at its own rate. The [Node host in the tests](../../../../../../test/fixtures/server/server-node.ts) admits a member for each accepted socket, tells the page which member it plays, and serves the link; its [page](../../../../../../test/fixtures/server/server-view.ts) names the same room in `Session.online` and the tree joins it. They use `ws` on Node and the browser's native WebSocket. The published package has no dependency on `ws`.

A client takes the match id from the room its tree asked for, so both ends must name the room the same way. The `signature` is what tells two builds apart.

Here is the same exchange in one scope with an in-memory transport. `server.ts` holds [the court and its room](../../../../../../test/fixtures/server/server.ts).

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CourtLogic, room } from "./server.ts"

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

A page does none of this by hand. Its tree selects `Session.online` and a `Session.Transport` layer answers with the connection and the member the room gave it. See [join from a scene tree](/guides/multiplayer/#join-from-a-scene-tree).

## Hold a member before the first link arrives

`host.admit` gives a lobby one member of the match for as long as the scope lives. Authenticate the caller before you admit it. Keep the `Seat` on the server: a public member id alone attaches no connection. `arena.ts` holds [the relay the library tests run](../../../../../../test/fixtures/players/arena.ts).

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ArenaLogic } from "./arena.ts"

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

- **Clock.** `SessionHost.pace(host)` advances the match at its own rate until its scope closes. Its options take `maxSteps` and `backlog` to control catch-up. For a shared clock or a test, run `yield* host.advance()` once per tick instead. Set `dt` to the scene's seconds per tick on the host and on every client. A client at another rate is refused.
- **Failure.** A rule or a policy that fails ends the match. `pace` logs the cause and the host closes every link, so each client learns that the match is over. The host takes no new connection after that. `pace` then fails with the same cause, for a server that restarts the match or reports it elsewhere.
- **Confirmation.** The host confirms a tick when the frame of every member is in. `confirmationDelay` is the number of ticks it waits for a late one, half of `maxPrediction` by default. A smaller delay confirms sooner and leaves less time for a slow link.
- **Members.** `host.members` lists the roster with `present` and `held`. `present` means a live link speaks for the member. `held` means a seat is taken, so nobody else can have it. `admit` fails with `SessionHost.SeatRejected` and the reason `full`, `occupied` or `denied`.
- **Authority.** `authority` is the name this machine goes by in the match, and the room unless you set it. It need not be a member, because a server plays nobody. Name a member only when this machine plays one.
- **Spectators.** `host.serve(null, connection)` attaches a peer that watches. It holds no member and submits nothing.
- **Load.** `host.peers` reports each link. `queued` is the number of packets waiting for it, `heard` is the newest tick it sent a frame for, and `live` turns false once the host has given it up.
- **State.** `host.session` is the running session. `Session.at(host.session.confirmed)` reads the confirmed commit by contract. `host.session.press(player, input)` acts for a member, and `host.session.submit(Scene, message)` sends a `Message.authority` without a policy. Pass `record: true` to `SessionHost.host` and call `host.session.recording()` for a tape that `Replay.run` accepts.

A peer that sends nonsense, floods the host or stops reading loses its own link. The match goes on without it.

## Run the services on the authority

Give the host the [policies](/guides/messages/#ask-a-service) of the match. They run once for each confirmed message, on this machine only. A policy that answers with a message puts it into the authority's frame, so every peer and every replay sees the same answer. The answer reaches the scene it names whichever member owns that scene.

```ts
import { Context, Schema } from "effect"
import { Message, Policy, Scene } from "arcadekit"

class Finished extends Message.make("Finished", { ticks: Schema.Int }) {}
const Sprint = Scene.simulation({
  name: "Sprint", model: Schema.Struct({ ticks: Schema.Int }), emits: [Finished]
})
const SprintLogic = Sprint.logic({
  init: () => ({ ticks: 0 }),
  step($) {
    const next = $.evolve({ ticks: n => n + 1 })
    return $.model.ticks === 99 ? next.emit(new Finished({ ticks: 100 })) : next
  }
})

class Scores extends Context.Service<Scores, { readonly save: (ticks: number) => Effect.Effect<void> }>()("Scores") {}
const saving = Policy.onConfirmed(Sprint, Finished).make(({ message }) =>
  Effect.gen(function*() {
    yield* (yield* Scores).save(message.ticks)
    return []
  }))

const ranked = SessionHost.host(Session.online(SprintLogic, { room: "sprint-1", seats: 2 }), {
  match: "sprint-1", signature: "sprint/1", authority: "sprint", policies: [saving]
})
```

A policy runs beside the ticks, so a slow service does not hold up the match. When more than 64 messages wait for their policies, or when a policy fails, the next `advance` fails and `pace` ends with that error. Use an [outbox](/guides/outbox/) for work that must survive a crash.

## When a link ends

`client.advance` and `client.settle` first apply everything the host had confirmed and then fail with the `Transport.Failure` that ended the link. In a scene tree the link reports `lost` or `desynced`, and the scene above it decides what to show and when to ask the room again.

To measure the traffic of a link, wrap the connection with `Profiler.traffic()` before you hand it over, as in [measure a transport](/guides/profiling/#measure-a-transport).

## Bound network work

`Transport.Connection` has one reader (`yield* link.receive`), one writer (`yield* link.send(packet)`) and an idempotent `link.close`. Supply an ordered text transport with interruptible reads and writes. The host sends each confirmed tick once, so the server-to-client direction must not drop packets. Wrap an accepted socket with `yield* Transport.webSocket(socket)` or dial with `yield* Transport.connect(url)`. Configure a payload limit at the WebSocket server as well, since the runtime assembles each message before the adapter sees it.

| Limit | Default | When exceeded |
| --- | --- | --- |
| `inputBudget` | 32 packets per peer between two ticks, or twice `maxPrediction` when that is more | The sender loses its link. Duplicates and late frames count. |
| `sendCapacity` | 64 packets waiting per peer | The slow peer loses its link. A replicated peer skips views instead and gets the newest one next. |
| input packet | 65,536 characters, as sent and as the host writes it again | The sender loses its link. `1e20` counts as the 21 digits it stands for. |
| late frames | one prediction window per peer | The presses and choices in later ones are dropped until the host has caught up, which takes in one frame per member each tick. |
| `maxPacketBytes` | 1 MiB | Reject an oversized UTF-8 packet. Size this for the initial snapshot too. |
| `capacity` and `maxQueuedBytes` | 64 inbound packets and 2 MiB | The connection fails on either limit. |
| `maxBufferedBytes` and `drainTimeoutMs` | 2 MiB and 2 seconds | The WebSocket writer waits for buffer space, then fails if still full. |
| `openTimeoutMs` | 10 seconds | A pending WebSocket handshake closes. |

`Transport.Failure` reports a `reason` such as `"backpressure"` and the affected `direction` when applicable. A successful write means the packet was accepted locally. The confirmed tick says what became of it. See [rooms and matchmaking](/guides/rooms/) for authenticating players and giving them a seat.

Run `pnpm run test:server` for offline touch controls and two Chromium clients playing through a Node WebSocket server. `pnpm run bench:server` times 1,000 two-player ticks including input, authority, broadcast and client reconciliation over in-memory links.
