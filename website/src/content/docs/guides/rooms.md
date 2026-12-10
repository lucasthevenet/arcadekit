---
title: "Rooms"
description: "A room is a scoped value where a program meets other peers. Learn how to join a room while a game runs, hold several rooms at once, watch who is in a room, and speak on channels."
---

A **room** is a scoped value where a program meets other peers. A program joins one while its game runs, stays in it across matches, and may hold several at once. A room says who is in it, and it carries a **channel** for each thing that speaks in it. One session plays on one channel, the next match plays on another, and what is said on one never reaches another. [Relays and wires](transports-and-relays.md) covers relays, `BroadcastChannel`, reconnecting sockets, and custom wires.

## Join a room while a game runs

Start the game alone with `Session.alone` and `Driver.start`. When the player invites a friend, join a room with `Room.join` and open the running game on it with `run.app.open`:

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";
// The page's "Invite a friend", which hands back the room code.
declare const invited: Effect.Effect<string>;

export const program = Effect.scoped(
  Effect.gen(function* () {
    // The game runs from its first frame, alone, with no room.
    const run = yield* Driver.start(
      Session.alone(Arena, { me: "ada", hz: 30 }).pipe(Seed.withSeed(1))
    );
    const code = yield* invited;
    // Join the room while the game runs, and shut before the room closes.
    const room = yield* Room.join({ relay, room: code, me: "ada" });
    yield* Effect.acquireRelease(
      run.app.open(room, { channel: "arena" }),
      () => run.app.shut
    );
    return yield* run.join;
  })
);
```

- The room lasts as long as the scope it was joined in. When that scope closes, the room closes its socket.
- `run.app.open` opens a channel on `room` and keeps the same world and tick count. Close the game to others with `run.app.shut` before the room's scope closes, since a tick after the room is let go dies.
- `Room.join` succeeds once the relay admits this peer, and fails with `Room.Closed` otherwise. [Relays and wires](transports-and-relays.md#connect-machines-through-a-relay) covers `reconnectFor` and relay refusals.

A room outlives the sessions played in it. Closing a session closes its channel and leaves the room open, so the next match opens another channel on the same room without reconnecting:

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Duel = App.define({});
const relay = "wss://relay.example.com/rooms";
declare const matchOver: Effect.Effect<void>;

const playMatch = (room: Room.Room, id: number, seed: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(
        Effect.gen(function* () {
          const session = yield* Session.make(Duel, {
            me: room.me,
            others: ["grace"],
            hz: 60,
          }).pipe(Seed.withSeed(seed));
          return yield* Session.connect(session, room, {
            channel: `match-${id}`,
          });
        })
      );
      yield* matchOver;
      yield* run.app.leave;
      // Leaving this scope stops the run and closes the channel, not the room.
    })
  );

export const series = Effect.scoped(
  Effect.gen(function* () {
    const room = yield* Room.join({ relay, room: "blue", me: "ada" });
    yield* playMatch(room, 1, 101);
    yield* playMatch(room, 2, 202);
  })
);
```

## Hold several rooms at once

Because a room is a scoped value, a program can hold several rooms at once in separate scopes. A party can stay in its party room while its players join a match room for one game, then leave the match room when the match ends:

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Party = App.define({});
const Match = App.define({});
const relay = "wss://relay.example.com/rooms";
declare const nextMatch: Effect.Effect<{
  readonly room: string;
  readonly host: string;
}>;

const playMatch = (me: string, roomName: string, host: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      // A second room, in a scope of its own.
      const matchRoom = yield* Room.join({ relay, room: roomName, me });
      yield* Driver.run(
        Session.join(Match, matchRoom, {
          channel: "match",
          host,
          hz: 30,
        })
      ).pipe(Effect.catchTag("SessionDropped", () => Effect.void));
      // Leaving this scope closes `matchRoom` while `partyRoom` stays open.
    })
  );

export const program = Effect.scoped(
  Effect.gen(function* () {
    const partyRoom = yield* Room.join({ relay, room: "party-7", me: "ada" });
    const party = yield* Driver.start(
      Session.host(Party, partyRoom, { channel: "party", hz: 30 }).pipe(
        Seed.withSeed(1)
      )
    );
    const found = yield* nextMatch;
    yield* playMatch(partyRoom.me, found.room, found.host);
    return yield* party.join;
  })
);
```

Each room owns its own socket and its own channels. Closing the inner scope closes `matchRoom` and tells the match room's peers that this peer left, while `partyRoom` and its channels stay open.

## Watch who is in a room

Read `room.members` for who is in the room now, or follow `room.changes` to update a UI whenever peers join or leave:

```ts
import type { Room } from "@arcadekit/net";
import { Effect, Stream } from "effect";

const list = document.querySelector("ul")!;
const render = (members: readonly string[]) =>
  Effect.sync(() => {
    list.replaceChildren(
      ...members.map((name) => {
        const item = document.createElement("li");
        item.textContent = name;
        return item;
      })
    );
  });

export const watch = (room: Room.Room) =>
  Effect.gen(function* () {
    // Current members, sorted by name, with `room.me` included.
    yield* render(room.members);

    // Every later change, until the room is let go or closes for good.
    yield* Stream.runForEach(room.changes, render).pipe(
      Effect.catchTag("RoomClosed", ({ code, reason }) =>
        Effect.sync(() => {
          list.textContent = `Room closed (${code}${reason === "" ? "" : `: ${reason}`}).`;
        })
      )
    );
  });
```

- `room.members` returns a sorted array of peer names, and it always includes `room.me`.
- `room.changes` is a `Stream` of member lists. It emits the current list at once, then emits each time the list changes. A slow reader gets the latest list rather than older snapshots.
- When the room's scope closes, `room.changes` ends cleanly. Once the room's socket closes for good, `room.changes` fails with `Room.Closed`, tagged `"RoomClosed"`.
- Right after `Room.join` succeeds, the relay sends the peers already in the room, so `room.members` starts with `[room.me]` and updates as those notices arrive.

## Speak on channels

A session opens its own channel through `Session.connect`, `Session.host`, `Session.join`, or `open`. A program that sends its own bytes, such as chat or matchmaking messages, opens a channel with `room.channel(name)`:

```ts
import type { Message, Room } from "@arcadekit/net";
import { Effect } from "effect";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const handle = (item: Room.Said | Message.Notice) => {
  if ("bytes" in item) {
    console.log(`${item.from}: ${decoder.decode(item.bytes)}`);
  } else if ("joined" in item) {
    console.log(`${item.joined} opened the channel`);
  } else {
    console.log(`${item.left} left the channel`);
  }
};

export const talk = (room: Room.Room, peer: string, began: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      // Give each conversation a distinct name, such as `match-${began}`.
      const channel = yield* room.channel(`match-${began}`);
      // Send to every other peer with this channel open.
      yield* channel.send(encoder.encode("ready"));
      // Send to one peer alone.
      yield* channel.send(encoder.encode("hello"), { to: peer });
      // Drain what arrived since the last call without waiting.
      const arrived = yield* channel.receive();
      for (const item of arrived) {
        handle(item);
      }
    })
  );
```

- `room.channel(name)` opens a channel in the current scope and closes it when that scope closes. Opening tells peers on that channel that this peer joined. Each peer with the channel open answers, so both see `{ joined: peer }`. Closing tells them `{ left: peer }`.
- `channel.send(bytes)` sends to every other peer in the room that has the channel open. `channel.send(bytes, { to: peer })` sends to `peer` alone. Frames for a channel this peer does not have open are dropped.
- `channel.receive()` returns `readonly (Room.Said | Message.Notice)[]` in arrival order and empties the inbox. Each item is either what another peer sent or a notice that a peer joined or left the channel.
- Neither `send` nor `receive` waits, so a tick that calls them stays one synchronous step. Both fail with `Room.Closed` once the room's socket closes for good. Both die if called after the channel's scope or the room's scope closes.
- Calling `room.channel(name)` with a name already open on the same room dies.
- Give each new match or conversation a distinct channel name, such as `match-${began}`. Reopening a closed name returns to the same conversation, so straggler messages from a peer still in the earlier conversation would arrive in the new one.

## Read the room from the address of the page

For prototypes or links shared among friends, read `room` and `peer` from `location.search` and pass them straight to `Room.join`:

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";

// For example: ?room=blue&peer=ada or ?room=blue&peer=grace&host=ada
const params = new URLSearchParams(location.search);
const roomName = params.get("room") ?? "blue";
const me = params.get("peer") ?? "ada";
const host = params.get("host");

const program = Effect.scoped(
  Effect.gen(function* () {
    const room = yield* Room.join({ relay, room: roomName, me });
    if (host === null) {
      return yield* Driver.run(
        Session.host(Arena, room, { channel: "arena", hz: 60 }).pipe(
          Seed.withSeed(1)
        )
      );
    }
    return yield* Driver.run(
      Session.join(Arena, room, { channel: "arena", host, hz: 60 })
    );
  })
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

Reading the address is the short case when the link already carries the room and peer names. Games with menus, invite codes, or parties start alone and join a room from inside, as [join a room while a game runs](#join-a-room-while-a-game-runs) shows.

## Read more

- [Relays and wires](transports-and-relays.md) covers relays, `BroadcastChannel`, reconnecting sockets, and custom wires.
- [Flows](flows.md) shows how a game moves between playing alone, gathering in a party, and playing matches.
- [Sessions](sessions.md) explains how sessions connect to channels and how a host orders ticks.
- [Hosting a relay](hosting-a-relay.md) shows how to run a relay on Node or Cloudflare.
- [Several players](../concepts/several-players.md) explains the multiplayer model.
- [`Room`](/reference/net/Room) in the API reference.
