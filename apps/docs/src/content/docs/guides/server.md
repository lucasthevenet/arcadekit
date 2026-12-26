---
title: "Servers, clients and transport"
topics: [server, transport]
---

`SessionHost.host` runs the authoritative session. Call `host.admit` to reserve a member for the lifetime of its scope. Tell the authenticated client which member it plays, then call `seat.serve` to attach the connection. The client joins with `SessionHost.join`.

Both ends must agree on the room ID and run the same `version` of the game. Name a `signature` as well when that does not tell two builds apart. Use the [two-car track](/guides/multiplayer/) for an in-memory exchange.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const room = "practice"
const wire = { match: room, signature: "race/1", maxPlayers: 2, dt: 1 / 30 }
const play = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackGame, { room, seats: 1 }), {
    ...wire, confirmationDelay: 2
  })
  const seat = yield* host.admit()
  const [local, remote] = yield* Transport.pair()
  yield* seat.serve(remote)
  const client = yield* SessionHost.join(TrackGame, local, { ...wire, player: seat.player })
  yield* client.advance()
  yield* host.advance()
  return yield* client.settle
}))
```

A page does none of this by hand. A node adds the match with `at: Session.room(…)`, and a `Session.Transport` layer answers with the connection and the member the room gave it. See [join from a page](/guides/multiplayer/#join-from-a-page).

## Hold a member before the first link arrives

`host.admit` gives a lobby one member of the match for as long as the scope lives. Authenticate the caller before you admit it. Keep the `Seat` on the server: a public member id alone attaches no connection.

```ts
const lobby = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackGame, { room, seats: 2 }), wire)
  yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(host)))
  const alice = yield* host.admit({ player: "0" })
  const [client, connection] = yield* Transport.pair()
  yield* alice.serve(connection)
  return yield* client.receive
}))
```

A link closing leaves the seat intact, and serving a new connection on the same seat is a reconnect. Closing the seat's scope releases the member: one of the match's own stays in the roster and plays neutral, and one admitted beyond them leaves the match at the next tick. Without a name, `admit` gives a newcomer an id that nobody had before in that match. For a seat limited to a match that has not started, pass `when` to check the confirmed state as the seat is handed out.

## Let a link bring its own players

`seat.serve` ties a link to one member that you admitted. `host.link` attaches a link that gets its players from the host, one for each seat that plays at that machine:

```ts
const couch = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackGame, { room, seats: 0 }), wire)
  const [local, remote] = yield* Transport.pair()
  yield* host.link(remote, { players: 2 })
  const client = yield* SessionHost.join(TrackGame, local, wire)
  client.play([0, 1])
  yield* client.advance()
  yield* host.advance()
  yield* host.advance()
  yield* client.advance()
  return client.mine // Who plays from which seat.
}))
```

- `players` is the most that this link can have. Zero lets it watch.
- `playing` gives it players at once, when the server already knows which seats play. `Session.Transport` gets them from the page as `playing`.
- The machine can change its mind during the match. A seat without a player gets one as soon as there is a place.
- The players leave with the link. Use `host.admit` for somebody who may come back.

## Own the clock and the connections

- **Clock.** `SessionHost.pace(host)` advances the match at its own rate until its scope closes. Its options take `maxSteps` and `backlog` to control catch-up. For a shared clock or a test, run `yield* host.advance()` once per tick instead. Give the game its `rate` in `Node.simulation`, and the host and every client run at it. Without one, set `dt` to the seconds one tick stands for on each of them. A client at another rate is refused.
- **Failure.** A rule or a policy that fails ends the match. `pace` logs the cause and the host closes every link, so each client learns that the match is over. The host takes no new connection after that. `pace` then fails with the same cause, for a server that restarts the match or reports it elsewhere.
- **Confirmation.** The host confirms a tick when the frame of every member is in. `confirmationDelay` is the number of ticks it waits for a late one, half of `maxPrediction` by default. A smaller delay confirms sooner and leaves less time for a slow link.
- **Pause.** `pause: { seconds: 30 }` lets each member [pause the match](/guides/multiplayer/#pause-a-match-together) for 30 seconds in total. Without it nobody can. Keep the clock running during a pause, because `host.advance` counts the allowance and starts the match again. `host.paused` names the member and the seconds left.
- **Members.** `host.members` lists the players with `present` and `held`. `present` means a live link speaks for the member. The rules see the same in `here` of [`Player.all`](/guides/multiplayer/#know-who-is-in-the-match). `held` means a seat is taken, so nobody else can have it. `admit` fails with `SessionHost.SeatRejected` and the reason `full`, `occupied` or `denied`.
- **Places.** `maxPlayers` is how many players the room takes. It is the `players` of the game unless you set it.
- **Spectators.** `host.serve(null, connection)` attaches a peer that watches. It holds no member and submits nothing.
- **Load.** `host.peers` reports each link. `queued` is the number of packets waiting for it, `players` is whom it speaks for, `heard` is the newest tick it sent a frame for, and `live` turns false once the host has given it up.
- **State.** `host.session` is the running session. `host.session.confirmed.game.read(track => track.car(player))` asks the root node something as of the newest confirmed tick. `host.session.press(player, input)` acts for a member, and `host.session.submit(message)` sends a `Message.authority` without a policy. Pass `record: true` to `SessionHost.host` and call `host.session.recording()` for a tape that `Replay.run` accepts.

A peer that sends nonsense, floods the host or stops reading loses its own link. The match goes on without it.

## Run the services on the authority

Give the host the [policies](/guides/messages/#ask-a-service) of the match. They run once for each confirmed message, on this machine only. The answer of a policy is part of the next tick, so every peer and every replay sees the same answer. A node hears it with `Node.told`.

```ts
import { Context, Schema } from "effect"
import { Message, Node, Policy } from "arcadekit"

class Finished extends Message.make("Finished", { ticks: Schema.Int }) {}
class Sprint extends Node.Service<Sprint>()("Sprint", {
  make: Effect.gen(function*() {
    const ticks = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      if ((yield* ticks.get) === 100) yield* Node.announce(new Finished({ ticks: 100 }))
    }))
  })
}) {}
const SprintGame = Node.simulation(Sprint, { emits: [Finished] })

class Scores extends Context.Service<Scores, { readonly save: (ticks: number) => Effect.Effect<void> }>()("Scores") {}
const saving = Policy.onConfirmed(SprintGame, Finished, ({ message }) =>
  Effect.gen(function*() {
    yield* (yield* Scores).save(message.ticks)
    return []
  }))

const ranked = SessionHost.host(Session.online(SprintGame, { room: "sprint-1", seats: 2 }), {
  match: "sprint-1", signature: "sprint/1", policies: [saving]
})
```

A policy runs beside the ticks, so a slow service does not hold up the match. When more than 64 messages wait for their policies, or when a policy fails, the next `advance` fails and `pace` ends with that error. Use an [outbox](/guides/outbox/) for work that must survive a crash.

## When a link ends

`client.advance` and `client.settle` first apply everything the host had confirmed and then fail with the `Transport.Failure` that ended the link. On a page `match.link` reports `lost` or `desynced`, and the node that added the match decides what to show and when to ask the room again.

To measure the traffic of a link, wrap the connection with `Profiler.traffic()` before you hand it over, as in [measure a transport](/guides/profiling/#measure-a-transport).

## Bound network work

`Transport.Connection` has one reader (`yield* link.receive`), one writer (`yield* link.send(packet)`) and an idempotent `link.close`. Supply an ordered text transport with interruptible reads and writes. The host sends each confirmed tick once, so the server-to-client direction must not drop packets. Wrap an accepted socket with `yield* Transport.webSocket(socket)` or dial with `yield* Transport.connect(url)`. Configure a payload limit at the WebSocket server as well, since the runtime assembles each message before the adapter sees it.

| Limit | Default | When exceeded |
| --- | --- | --- |
| `inputBudget` | 32 packets per peer between two ticks, or twice `maxPrediction` when that is more | The sender loses its link. Duplicates and late frames count. |
| `sendCapacity` | 64 packets waiting per peer | The slow peer loses its link. A replicated peer skips views instead and gets the newest one next. |
| input packet | 65,536 characters, as sent and as the host writes it again | The sender loses its link. `1e20` counts as the 21 digits it stands for. |
| late frames | one prediction window per peer | The presses and choices in later ones are dropped until the host has caught up, which takes in one frame per member each tick. |
| `maxPacketBytes` | 1 MiB, or 256 KiB over WebRTC | Reject an oversized UTF-8 packet. Size this for the initial snapshot too. |
| `capacity` and `maxQueuedBytes` | 64 inbound packets and 2 MiB | The connection fails on either limit. |
| `maxBufferedBytes` and `drainTimeoutMs` | 2 MiB and 2 seconds | The WebSocket writer waits for buffer space, then fails if still full. |
| `openTimeoutMs` | 10 seconds | A pending WebSocket handshake or WebRTC link closes. |

`Transport.Failure` reports a `reason` such as `"backpressure"` and the affected `direction` when applicable. A successful write means the packet was accepted locally. The confirmed tick says what became of it. See [rooms and matchmaking](/guides/rooms/) for authenticating players and giving them a seat.

Run `pnpm run test:server` for offline touch controls and two Chromium clients playing through a Node WebSocket server. `pnpm run bench:server` times 1,000 two-player ticks including input, authority, broadcast and client reconciliation over in-memory links.
