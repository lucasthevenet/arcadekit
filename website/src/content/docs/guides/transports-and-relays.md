---
title: "Relays and wires"
description: "A session holds no socket. A room carries its messages: between tabs of one browser, between machines through a relay, or over a wire of your own."
---

A **room** is where a program meets the other peers, since a session holds no socket. A program joins one while its game runs, and stays in it across games. `room.members` says who is in it, and `room.channel(name)` opens a **channel** of it, which has two calls that don't wait: `send(bytes)` to every other peer with that channel open, and `receive()`, which returns what has arrived on it since the last call. Each returns an Effect. Between machines, a room is held by a **relay**. [Rooms](rooms.md) shows how to join a room while a game runs, hold several at once, watch `room.changes`, and speak on channels.

## Connect a session to a channel

`Session.connect(session, room, { channel })` opens a channel of the room under that name, and returns what a driver steps in the session's place. Each tick, it passes the session what arrived on the channel, runs the session's tick, and sends what the session produced. It sends even when the tick waited or failed, so a session that stops because the peers drifted apart tells the others first.

There is no default room. A multiplayer game without one doesn't compile, so every way of reaching the other peers is a choice you make.

| Room | Connects |
| --- | --- |
| `Room.joinBroadcastChannel(name, { me })` | The tabs, windows and workers of one browser, with no server |
| `Room.join({ relay, room, me })` | Machines, through a relay |
| `Room.fromWire(wire, { me })` | Anything that carries bytes and text, such as a data channel or a port |
| `Hub.make(options)` | Peers in one test, in memory. See [testing several peers](testing-peers.md#connect-several-peers) |

A room must deliver every message, in any order. The session drops duplicates. It also keeps what it sent until every other peer has said it heard it, and sends it again when its channel says a peer came to it, so a socket that drops and connects again, or a peer that opens the channel late, loses nothing.

A room is open for as long as the scope it is joined in, and a channel for as long as the scope it is opened in. A channel used after that dies and says so. The connection holds its channel: its `close` closes the session and the channel, and so does closing the scope it was made in, so the others on the channel hear that the peer went however its game ends. `Driver.run` closes the connection when it ends. The room stays open, so a room outlives the sessions played in it. Each session plays on a channel of its own: what is said on one never reaches another. A program that sends and receives itself opens a channel of its own, and calls its `send` and `receive`.

## Connect peers within one browser

Every peer that joins `Room.joinBroadcastChannel(name, { me })` with the same name hears every other: the tabs, windows and workers of one browser, or the threads of one process. It doesn't reach other machines. `me` is the peer's name, as its session has it.

- The frame loop pauses while its tab is hidden, and the other peers wait for a paused peer. To run two peers in two tabs of one browser, run each page with `whenHidden: "play"`, as [keep playing in a background tab](sessions.md#keep-playing-in-a-background-tab) shows, or use two windows side by side.
- Each peer tells the others it joined when its room opens, and that it left when its room closes, as a relay does. `Browser.runMain` closes the room when the page is closed for good, and the `connected.away` of each other peer then lists it. A tab that is killed, or a worker that is terminated, says nothing.
- Nothing authenticates the sender here. A peer can send a message in [another peer's name](../concepts/several-players.md#only-a-relay-vouches-for-who-issued-an-action).

## Connect machines through a relay

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Plugin, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Game = Plugin.make("game/Game", {});

const program = Effect.scoped(
  Effect.gen(function* () {
    // A WebSocket to "wss://relay.example.com/rooms/blue?peer=ada"
    const room = yield* Room.join({
      relay: "wss://relay.example.com/rooms",
      room: "blue",
      me: "ada",
    });
    return yield* Driver.run(
      Effect.gen(function* () {
        const session = yield* Session.make(App.define({ plugins: [Game] }), {
          me: room.me,
          others: ["grace"],
          hz: 60,
        }).pipe(Seed.withSeed(1));
        return yield* Session.connect(session, room, { channel: "game" });
      })
    );
  })
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

`Room.join({ relay, room, me })` opens a WebSocket to a relay at an address that names the room and the peer, as `Relay.address` writes it. It succeeds once the relay has let the peer in, and fails with `Room.Closed`, with the relay's reason, when it doesn't. It uses the standard `WebSocket`, which pages, workers and Node 22 all have.

| Option | Default | What it does |
| --- | --- | --- |
| `reconnectFor` | `30_000` | How long, in milliseconds, it keeps trying to connect again once a socket that was open drops. `0` never does |

The relay forwards what one peer of a room sends to the room's other peers, and reads only its envelope: who sent it, and the channel's name. It runs no game and stores nothing about one. A room belongs to nobody. The first peer to connect opens it, and it closes when the last peer leaves. The relay holds each peer to the name it connected under, and refuses an envelope in another peer's name. You host the relay yourself, and the host decides who may connect under a name, as [hosting a relay](hosting-a-relay.md#check-who-connects-under-a-name) shows.

When the socket drops, the game goes on:

- The room connects again, waiting longer each time, up to two seconds. What the session sends meanwhile is buffered.
- The relay tells the room the peer joined again, and tells the peer who is there. Each channel hears the peers on it come back, every session then sends again what some peer hasn't heard, and the game continues where it was.
- While a peer is gone, the others wait for it. `connected.away` lists the peers the channel said went from it and that haven't come back. Show that list to the player.
- They wait for as long as `Session.connect(session, room, { channel, awayFor })` says, in milliseconds, 60,000 by default. Then the tick fails with `Session.AwayTooLong`, naming the peers that stayed away, and the driver stops and fails with it, so a program catches it by its tag.
- A peer that [left the game](sessions.md#leave-a-game) with `leave` isn't waited for. It is never in `away`, and its socket closing fails no tick.

The game ends for that peer when the socket closes for good: when it never opened, when the relay refused it, or when it couldn't connect again within `reconnectFor`. From then on, `send` and `receive` fail with `Room.Closed`, so the next tick fails, and the driver stops and fails with it, so a program catches it by its tag, `"RoomClosed"`. The error carries the close code and the relay's reason, such as `"name taken"` when the peer's name is already in the room. It tries a taken name again, since the relay may not have seen the socket that held it close yet: for a second as it first comes in, as when a room is let go and joined again at once under its name, and for `reconnectFor` while it connects again. The relay says the same of a name another peer holds, so `Room.join` refuses one of those a second or so after it is asked, not at once. That is so when the relay closes the socket with 1008 and the reason `"name taken"`, as a host that closes it with the refusal's code and reason does, such as `examples/relay`. A host that turns the peer away at the door with an HTTP status, as the kit's Cloudflare room does, tells the room nothing: it fails at once with 1006, and a name taken as it comes in is not tried again there.

## Carry messages over a wire of your own

```ts
import { Room } from "@arcadekit/net";

declare const data: RTCDataChannel;
data.binaryType = "arraybuffer";

export const joinOverData = (me: string) =>
  Room.fromWire(
    {
      send: (bytes) => data.send(bytes),
      listen(onData) {
        const hear = ({ data: frame }: MessageEvent<string | ArrayBuffer>) =>
          onData(typeof frame === "string" ? frame : new Uint8Array(frame));
        data.addEventListener("message", hear);
        return () => data.removeEventListener("message", hear);
      },
    },
    { me }
  );
```

`Room.fromWire(wire, { me })` joins a room over anything else that carries bytes and text, in the scope it runs in.

- What its channels say travels as the bytes `Message.encodeEnvelope` writes, and a relay's notices as the text `Message.encodeNotice` writes. The wire hands `onData` bytes as a `Uint8Array` and text as a string. What is neither an envelope nor a notice is dropped, since nothing that comes off a wire is trusted.
- The wire must deliver every frame. A WebSocket does, and a data channel does once it is configured to.
- It stops listening when its scope closes, and its channels die from then on. Opening and closing the wire itself is the program's.
- It authenticates no sender, unless whatever is at the other end of the wire does.
- It knows who is in the room only from the notices the wire carries, and doesn't tell the other peers that this one joined or left. Send them `Message.encodeNotice({ joined: me })` when the wire opens and `Message.encodeNotice({ left: me })` before it closes, or `connected.away` never lists a peer that is gone.

Whatever carries neither bytes nor text can carry a room too: the wire's `send` and `listen` turn the bytes into what it carries, and back.

## Read more

- [Rooms](rooms.md), [flows](flows.md), and [hosting a relay](hosting-a-relay.md).
- [`Room`](/reference/net/Room) and [`Relay`](/reference/net/Relay) in the API reference.
