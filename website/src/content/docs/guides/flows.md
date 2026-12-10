---
title: "Flows"
description: "Eight ways a game goes online: room codes, opening a solo game to friends, parties with a matchmaker, dedicated servers, late join, watching, ranked matches, and URL rooms."
---

A multiplayer game runs the same simulation on each player's machine, and each way of getting players together picks a room and a session. The eight flows below show the common shapes. [Several players](../concepts/several-players.md) explains the model behind them.

## A room by a code

One player joins a room named by a short code and hosts the game on it with `Session.host`. A friend types that code, joins the same room, and joins the host's session with `Session.join`.

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";

export const host = (code: string, me: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: code, me });
      return yield* Session.host(Arena, room, {
        channel: "arena",
        hz: 30,
      }).pipe(Seed.withSeed(1));
    })
  );

export const friend = (code: string, hostName: string, me: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: code, me });
      return yield* Session.join(Arena, room, {
        channel: "arena",
        host: hostName,
        hz: 30,
      });
    })
  );
```

Both peers pass the same room name, channel, and `hz`. The friend passes the host's name as `host`. Because `Driver.run` owns the scope of `Room.join`, the WebSocket closes when the run ends.

## A game opened to friends

A player starts playing from the first frame with `Session.alone` and no room. When the player invites a friend, the program joins a room and calls `run.app.open` on the running session. The friend joins with `Session.join` and receives a save of the world as it stands. Calling `run.app.shut` closes the party and lets the host keep playing alone.

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";

// Effects resolved by the page's "Invite a friend" and "Close the party" buttons.
declare const invited: Effect.Effect<string>;
declare const closed: Effect.Effect<void>;

export const ada = Effect.scoped(
  Effect.gen(function* () {
    const run = yield* Driver.start(
      Session.alone(Arena, { me: "ada", hz: 30 }).pipe(Seed.withSeed(1))
    );
    const code = yield* invited;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const room = yield* Room.join({ relay, room: code, me: "ada" });
        yield* run.app.open(room, { channel: "arena" });
        // Shut before the room's scope closes, so the game goes on alone.
        yield* Effect.ensuring(closed, run.app.shut);
      })
    );
    return yield* run.join;
  })
);

export const grace = (code: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: code, me: "grace" });
      return yield* Session.join(Arena, room, {
        channel: "arena",
        host: "ada",
        hz: 30,
      });
    })
  );
```

Call `run.app.shut` before the room's scope ends. Each friend receives a farewell and ends with `Session.Dropped`. The host issues `Session.Left` with `vanished: true` for each friend, closes the channel, and keeps ticking the same world alone.

## A party with a matchmaker

Friends gather in a party room with `Lobby.plugin`. Once the lobby enters `"playing"`, the leader asks a matchmaker outside the kit where the match plays and writes that address into the party's game state with an action. Every member reads the address from the party's state on the same tick and joins the match in a second room while keeping the party's room open.

```ts
import { Lobby, Room, Session } from "@arcadekit/net";
import {
  Action,
  App,
  Driver,
  Field,
  Plugin,
  Seed,
  Singleton,
  View,
} from "arcadekit";
import { Effect, Option, Schema, Stream } from "effect";

const MatchAddress = Schema.Struct({
  relay: Schema.String,
  room: Schema.String,
  channel: Schema.String,
  host: Schema.String,
});
type MatchAddress = typeof MatchAddress.Type;

const Party = Lobby.plugin({ players: 2, leader: true });
const Found = Action.define("party/Found", { payload: MatchAddress });
const Trip = Singleton.define(
  "party/Trip",
  { match: Field.json<MatchAddress | null>(null) },
  { match: null }
);
const MatchView = View.define<MatchAddress | null>("party/Match", null);

const PartyGame = App.define({
  plugins: [
    View.plugin,
    Party,
    Plugin.make("party/Trip", {
      handlers: [
        Action.handler(Found, function* (match, { from }) {
          const { members } = yield* Singleton.Read(Party.Held);
          if (from !== undefined && members[0] === from) {
            (yield* Singleton.Write(Trip)).match = match;
          }
        }),
      ],
      systems: [
        View.publish(MatchView, function* () {
          return (yield* Singleton.Read(Trip)).match;
        }),
      ],
    }),
  ],
});
const Match = App.define({});

// Your matchmaker, outside the kit, returns where the match plays.
declare const findMatch: (
  players: readonly string[]
) => Effect.Effect<MatchAddress>;

export const joinMatch = (match: MatchAddress, me: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({
        relay: match.relay,
        room: match.room,
        me,
      });
      return yield* Session.join(Match, room, {
        channel: match.channel,
        host: match.host,
        hz: 30,
      });
    })
  );

export const leader = (partyRoom: Room.Room) =>
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(
        Session.host(PartyGame, partyRoom, {
          channel: "party",
          hz: 30,
          entry: Party.entry,
          admit: Party.admit,
        }).pipe(Seed.withSeed(1))
      );
      const ui = run.ui!;
      const playing = yield* ui.changes(Party.View).pipe(
        Stream.filter((view) => view.phase === "playing"),
        Stream.runHead,
        Effect.flatMap(
          Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })
        )
      );
      const match = yield* findMatch(playing.players);
      yield* ui.send(Found, match);
      // Each member watches MatchView and plays in a second room while partyRoom stays open.
      const address = yield* ui.changes(MatchView).pipe(
        Stream.filter((value): value is MatchAddress => value !== null),
        Stream.runHead,
        Effect.flatMap(
          Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })
        )
      );
      yield* joinMatch(address, partyRoom.me);
      return yield* run.join;
    })
  );
```

[`examples/party`](../../../../../examples/party) builds the complete flow, including opening the party from a solo game, cancelling a search, and returning to the party after each match.

## A server to join

A dedicated server under Node runs `Session.host` with `plays: false` and ticks at its `hz` whether or not anyone is connected. Players join the server's room and session with `Session.join`. To resume a persistent world across restarts, pass `save` to `Session.host` instead of piping `Seed.withSeed`.

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import type { Save } from "arcadekit";
import { Effect } from "effect";

const Meadow = App.define({});
const relay = "wss://relay.example.com/rooms";

export const server = (saved?: Save.Save) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: "meadow", me: "server" });
      const options = { channel: "meadow", hz: 20, plays: false };
      return saved === undefined
        ? yield* Session.host(Meadow, room, options).pipe(Seed.withSeed(1))
        : yield* Session.host(Meadow, room, { ...options, save: saved });
    })
  );

export const player = (me: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: "meadow", me });
      return yield* Session.join(Meadow, room, {
        channel: "meadow",
        host: "server",
        hz: 20,
      });
    })
  );
```

With `plays: false`, the server is in the game for nobody, and anything its app enqueues is dropped. When begun from a `save`, the host issues `Session.Resumed` on its first tick so handlers can clear players from the previous run. Outside a browser, `Driver.run` ticks on a timer. [`examples/server`](../../../../../examples/server) shows a full Node server that writes saves to disk.

## Join a match in progress

A host can accept newcomers at any tick. When a peer calls `Session.join`, the host's `admit` decides beside the ticks whether to let it in or refuse it with a typed error. Once admitted, the host issues `Session.Joined` from that peer on the next tick, takes a save of the world after that tick, and sends the save plus every turn after it.

```ts
import { Room, Session } from "@arcadekit/net";
import { Action, App, Driver, Field, Plugin, Seed, Singleton } from "arcadekit";
import { Effect, Schema } from "effect";

class Full extends Schema.TaggedError<Full>()("Full", {}) {}
const Entry = Session.entry({ refusal: Full });

const Roster = Singleton.define(
  "arena/Roster",
  { players: Field.json<readonly string[]>([]) },
  { players: [] }
);
const joined = Action.handler(Session.Joined, function* (_, { from }) {
  if (from === undefined) {
    return;
  }
  const roster = yield* Singleton.Write(Roster);
  if (!roster.players.includes(from)) {
    roster.players = [...roster.players, from];
  }
});
const left = Action.handler(Session.Left, function* ({ vanished }, { from }) {
  const roster = yield* Singleton.Write(Roster);
  roster.players = roster.players.filter((name) => name !== from);
  if (vanished) {
    // The peer dropped without calling `leave`, or crashed.
  }
});
const Arena = App.define({
  plugins: [Plugin.make("arena/Players", { handlers: [joined, left] })],
});
const relay = "wss://relay.example.com/rooms";

export const host = (maxPlayers: number) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: "open", me: "ada" });
      return yield* Session.host(Arena, room, {
        channel: "arena",
        hz: 30,
        entry: Entry,
        admit: ({ app, watch }) =>
          Effect.gen(function* () {
            if (watch) {
              return;
            }
            const { players } = yield* app.read(Singleton.Read(Roster));
            if (players.length >= maxPlayers) {
              return yield* Full.make({});
            }
          }),
      }).pipe(Seed.withSeed(1));
    })
  );

export const newcomer = (me: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: "open", me });
      return yield* Session.join(Arena, room, {
        channel: "arena",
        host: "ada",
        hz: 30,
        entry: Entry,
      });
    })
  );
```

Handle `Session.Joined` to spawn a player's entities and `Session.Left` to remove them or hand them to a bot. A game using `Lobby.plugin` allows late join by default, with `joinWhilePlaying: true`, so a newcomer joins the lobby, watches the current match, and plays the next. Set `joinWhilePlaying: false` to refuse newcomers with `"begun"` while a match runs. Players of that match can still reconnect under their own name.

## Watch a match

Pass `watch: true` to `Session.join` to spectate a running game.

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver } from "arcadekit";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";

export const watch = (roomName: string, hostName: string, me: string) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: roomName, me });
      return yield* Session.join(Arena, room, {
        channel: "arena",
        host: hostName,
        hz: 30,
        watch: true,
      });
    })
  );
```

The host sends the save and every turn after it, and the watcher runs only the host's turns without predicting ahead. The host issues no `Session.Joined` and no `Session.Left` for a watcher, so it is in the game for nobody. Calls to `enqueue` on its app succeed, and whatever they queue is dropped and applied nowhere.

## A ranked match of two

For a fixed match where every move counts on the tick it was made, both peers order the session together with `Session.make` and `Session.connect`. Both pass the same `seed`, `hz`, room, channel, and peer names, with each naming itself in `me` and the other in `others`.

```ts
import { Relay, Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Effect } from "effect";

const Duel = App.define({});
const relay = "wss://relay.example.com/rooms";

export const match = (
  roomName: string,
  me: string,
  opponent: string,
  seed: number
) =>
  Driver.run(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: roomName, me });
      const session = yield* Session.make(Duel, {
        me,
        others: [opponent],
        hz: 60,
      }).pipe(Seed.withSeed(seed));
      return yield* Session.connect(session, room, { channel: "duel" });
    })
  );

// On the relay host, lock the room to those two players.
export const admitToRoom = (
  url: string,
  proven: Relay.Proven,
  present: readonly Relay.Member[],
  players: readonly [string, string]
) => Relay.join(url, proven, present, { peers: players });
```

Rollback is on by default, with `ahead: 8`, so each player sees their own moves on the next tick. Pass `{ peers }` to `Relay.join` on the relay host so nobody else can enter that room.

## A room from the address of the page

For a prototype or a link shared among friends, read `room`, `peer`, and `host` from `new URLSearchParams(location.search)` and join on startup.

```ts
import { Room, Session } from "@arcadekit/net";
import { App, Driver, Seed } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Arena = App.define({});
const relay = "wss://relay.example.com/rooms";

const params = new URLSearchParams(location.search);
const roomName = params.get("room") ?? "blue";
const me = params.get("peer") ?? "ada";
const hostName = params.get("host");

const program = Driver.run(
  Effect.gen(function* () {
    const room = yield* Room.join({ relay, room: roomName, me });
    return hostName === null || hostName === me
      ? yield* Session.host(Arena, room, { channel: "arena", hz: 30 }).pipe(
          Seed.withSeed(1)
        )
      : yield* Session.join(Arena, room, {
          channel: "arena",
          host: hostName,
          hz: 30,
        });
  })
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

Open `?room=blue&peer=ada` in one tab to host and `?room=blue&peer=grace&host=ada` in another to join. A full game does not ask players to edit an address. It starts alone with `Session.alone` and opens a room from inside when the player asks.

## Read more

- [Several players](../concepts/several-players.md) explains the model behind rooms, sessions, and lobbies.
- [Rooms](rooms.md), [sessions](sessions.md), and [lobbies](lobbies.md) cover each API in detail.
- [Relays and wires](transports-and-relays.md) and [hosting a relay](hosting-a-relay.md) cover relays, `BroadcastChannel`, reconnection, custom wires, and relay servers.
- [`examples/party`](../../../../../examples/party) shows a page that plays alone from the first frame, opens to friends by a code, and joins matches found by a stub matchmaker.
- [`examples/server`](../../../../../examples/server) shows a dedicated server under Node that hosts a persistent world with `plays: false` and saves to disk.
