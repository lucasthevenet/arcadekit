---
title: "Servers, clients and transport"
topics: [server, transport]
---

A room runs a match on your server. `Room.open` opens it, `Room.pace` is its clock, and `room.admit` lets a machine in. The room is the authority: it decides which input belongs to each tick, and every page follows it.

This server uses `TrackGame` from [Multiplayer prediction and rollback](/guides/multiplayer/), and opens a WebSocket for each page:

```ts
import { Effect, Schema } from "effect"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const Pass = Schema.Struct({ token: Schema.String })
/** However your server knows people. It gives the id of an account. */
declare const accountOf: (token: string) => Effect.Effect<string, "unknown">

const harbor = Effect.gen(function*() {
  const room = yield* Room.open(TrackGame, { name: "practice", grace: 30 })
  yield* Effect.forkScoped(Room.pace(room))
  return room
})

/** Run this for each socket that a page opens. */
const enter = Effect.fn(function*(room: Room.Room, socket: Transport.WebSocketLike) {
  const link = yield* Transport.webSocket(socket)
  const caller = yield* Effect.timeout(Room.greet(link), "10 seconds")
  const account = yield* Schema.decodeUnknownEffect(Pass)(caller.pass).pipe(
    Effect.flatMap(({ token }) => accountOf(token)), Effect.option
  )
  if (account._tag === "None") return yield* caller.refuse("denied")
  yield* room.admit(caller, { key: account.value, players: 2 })
}, Effect.scoped)
```

The page needs no more than [the way to the server](/guides/multiplayer/#join-from-a-page). The library writes and reads the first messages, so your app has no handshake of its own.

The game says how many players it is for and how fast it runs, with `players` and `rate` of `Node.simulation`. A game that says neither has 16 places and 60 ticks a second.

## Let a machine in

1. **`Room.greet(link)`** reads who is there. `room` and `game` are what they want to play, `seats` is how many people want to, and `pass` is what the page gave to `Session.room`. All of it comes from a client, so believe none of it before you have checked it. `greet` waits for as long as the other end says nothing, so give it a timeout.
2. **`caller.refuse(reason)`** says no. The page has the reason on its [link](/guides/multiplayer/#join-from-a-page), and the link closes.
3. **`room.admit(caller, admission)`** lets the caller in, and serves it until its link ends. It fails with `Session.Refused` for a caller that cannot be in the match, which has been told why by then. That is one of another version, one that asks for another room, or one for whom there is no place.

| `admission` | What it does |
| --- | --- |
| `key` | Who this is, as only your server knows it. Never use what the client says it is. The same key gets [the same players back](#keep-the-place-of-somebody-who-drops). |
| `players` | At most this many players for this machine. By default as many as people want to play there. Zero lets it watch. |
| `wait` | Let it watch while the match is full, and play as soon as there is a place. Without it, the caller is refused as `full`. |

The machine can change its mind during the match, with [`playing`](/guides/multiplayer/#play-with-several-people-at-one-machine) in the page. A seat that is taken out gives its player back, and a seat that is added gets one as soon as there is a place.

## Keep the place of somebody who drops

A link breaks sooner or later. With `grace: 30`, the players of a key stay in the match for 30 seconds after that. They stand still, `Player.here` is `false` for them so a bot can take over, and nobody else gets their place.

Coming back is the same call as coming for the first time. The page opens the match again, your server finds the same account, and `admit` with the same `key` gives the same players back.

- **Without a `key`** nobody can come back, so the players leave with the link.
- **The newest link of a key counts.** An older one is refused as `closed`, so a page that comes back need not wait until the server has noticed the loss.
- **Closing the page** looks like a broken link, so the players stay for the `grace` too. Let `playing` give no seats before the page leaves, to free the place at once.
- **`room.drop(key)`** lets somebody go. Their players leave on the next tick and their link is refused as `denied`. Refuse them at the door as well, or they come straight back.

## Fill the match

`fill: 4` keeps at least four players in the match. Nobody is at the controls of those whom nobody has taken, so [a bot of the game](/guides/input/#let-a-bot-play) can play them. The next caller takes over the first of them as it stands. When people leave and fewer than four are left, new players take their place.

A lobby has often decided who gets which place. Give their keys to `reserve`, by [slot](/guides/multiplayer/#know-who-is-in-the-match):

```ts
/** Red is slot 0 and blue is slot 1, whoever connects first. */
const duel = (red: string, blue: string) =>
  Room.open(TrackGame, { name: "duel-1", reserve: [red, blue], grace: 30 })
```

The places wait `grace` for them, as after a broken link. A null leaves the place free for anybody. See [rooms and matchmaking](/guides/rooms/).

## Save a match and go on later

`room.save` gives the confirmed match and the keys of its players as text. `Room.open` takes it as `resume`, on this server or on another one:

```ts
const moved = Effect.fn(function*(room: Room.Room) {
  const saved = yield* room.save
  return yield* Room.open(TrackGame, { name: room.name, grace: 30, resume: saved })
})
```

Everybody with a key finds their player when they come back within the `grace`. Keep the text as secret as the keys are. `Room.open` fails with `Session.InvalidCheckpoint` for text of another game or another `version`, and for no other reason.

## Look into the match

- **`room.members`** lists the players by slot, with `here` and `key`. `here` is `false` while no link speaks for them. The rules see the same in [`Player.all`](/guides/multiplayer/#know-who-is-in-the-match), without the key.
- **`room.read(track => track.car(player))`** asks the root of the game something, as of the confirmed tick.
- **`room.tell(message)`** tells the game a `Message.authority` on the next tick, as a policy does.
- **`room.recording`** has the match for `Replay.run` when you open the room with `record: true`. There are no keys in it.

## Own the clock

- **`Room.pace(room)`** runs the match at the rate of its game. Its options take `maxSteps` and `backlog` to control catch-up. For a shared clock or [a test](/guides/multiplayer/#try-a-match-over-a-slow-link), run `yield* room.advance` once per tick instead.
- **A rule or a policy that fails** ends the match. `pace` logs the cause and fails with it, for a server that opens the match again or reports it elsewhere. Every link is refused as `closed`, and so is everybody who comes later.
- **Closing the scope** of the room ends the match in the same way.
- **`confirmationDelay`** is how many ticks the room waits for a frame that is late, half of `maxPrediction` by default, and one in a [game with `authority: "server"`](/guides/hidden-information/#when-many-play). A smaller delay confirms sooner and leaves less time for a slow link.
- **`packets`** is how many packets a second each page gets, in such a game. [Set it when many play](/guides/hidden-information/#when-many-play). Without it there is one for each tick.
- **`maxPrediction`** is how far a machine may [run ahead](/guides/multiplayer/#when-the-connection-exceeds-the-prediction-window). The pages learn it from the room.
- **`pause: { seconds: 30 }`** lets each player [pause the match](/guides/multiplayer/#pause-a-match-together) for 30 seconds in total. Without it nobody can. Keep the clock running during a pause, because the room counts the seconds and starts the match again.

A machine that sends nonsense, floods the room or stops reading loses its own link. The match goes on without it.

## Run the services on the authority

Give the room the [policies](/guides/messages/#ask-a-service) of the match. They run once for each confirmed message, on this machine only. The answer of a policy is part of the next tick, so every peer and every replay sees the same answer. A node hears it with `Node.told`.

```ts
import { Context } from "effect"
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

const ranked = Room.open(SprintGame, { name: "sprint-1", policies: [saving] })
```

A policy runs beside the ticks, so a slow service does not hold up the match. When more than 64 messages wait for their policies, or when a policy fails, `pace` ends with that error. Use an [outbox](/guides/outbox/) for work that must survive a crash.

## When a link ends

On a page, `match.link` reports `refused`, `lost` or `desynced`. The node that added the match decides what to show and when to ask the room again.

To measure the traffic of a link, wrap the connection with `Profiler.traffic()` from `@arcadekit/devtools` before you hand it over, as in [measure a transport](/guides/profiling/#measure-a-transport). To let a coding agent read the rooms of a server, see [read a server that runs rooms](/guides/agents/#read-a-server-that-runs-rooms).

## Bound network work

`Transport.Connection` has one reader (`yield* link.receive`), one writer (`yield* link.send(packet)`) and an idempotent `link.close`. Supply an ordered transport for text and bytes, with interruptible reads and writes. The room sends each confirmed tick once, so the server-to-client direction must not drop packets. The other direction should not either: when a page sent a press or a message and that packet never arrives, the room holds back what its players press and say after it, to keep the order. It gives up after 600 ticks, or once more than two prediction windows of such frames wait. Wrap an accepted socket with `yield* Transport.webSocket(socket)` or dial with `yield* Transport.connect(url)`. Configure a payload limit at the WebSocket server as well, since the runtime assembles each message before the adapter sees it.

| Limit | Default | When exceeded |
| --- | --- | --- |
| packets of one link | 32 between two ticks, or twice as many as a page can run ahead when that is more: `maxPrediction`, and some with a low `packets` | The sender loses its link. Duplicates and late frames count. |
| packets waiting for one link | 64 | The slow machine loses its link. In a [game with `authority: "server"`](/guides/hidden-information/) a page that is behind gets what it missed in one packet, and loses its link only when it takes nothing for too long. |
| input packet | 65,536 characters, as sent and as the room writes it again | The sender loses its link. `1e20` counts as the 21 digits it stands for. |
| late frames | one prediction window per player | The presses and messages in later ones are dropped until the room has caught up. |
| `maxPacketBytes` | 1 MiB, or 256 KiB over WebRTC | Reject an oversized UTF-8 packet. Size this for the initial snapshot too, which is the state of the match in one packet. [Meshes](/guides/physics3d/#use-the-triangles-of-a-level) come ahead of it in packets of 16 KiB. |
| `capacity` and `maxQueuedBytes` | 64 inbound packets and 2 MiB | The connection fails on either limit. |
| `maxBufferedBytes` and `drainTimeoutMs` | 2 MiB and 2 seconds | The WebSocket writer waits for buffer space, then fails if still full. |
| `openTimeoutMs` | 10 seconds | A pending WebSocket handshake or WebRTC link closes. |

`Transport.Failure` reports a `reason` such as `"backpressure"` and the affected `direction` when applicable. A successful write means the packet was accepted locally. The confirmed tick says what became of it. A link that one end closes still delivers what that end had sent before.

Run `pnpm run test:server` for offline touch controls and two Chromium clients playing through a Node WebSocket server. `pnpm run bench:server` times 1,000 two-player ticks including input, authority, broadcast and client reconciliation over in-memory links.
