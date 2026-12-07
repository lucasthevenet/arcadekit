---
title: "Lobbies"
description: "A lobby is where the peers of a game meet before it begins. Learn how peers that know only a room agree on who plays, a seed, the game's settings and each player's pick, and start the same game."
---

A **lobby** is where the peers of a game meet before it begins. Peers that know only the room agree there on who plays, a seed, the game's settings and what each player picked, and each makes its [session](sessions.md) from what they agreed, so every peer begins the same game.

## Meet in a lobby

```ts
import { Lobby, Room, Session } from "@arcadekit/net";
import { App, Driver, Plugin } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect, Schema } from "effect";

const Duel = App.define({ plugins: [Plugin.make("game/Game", {})] });
const Settings = Schema.Struct({ map: Schema.String });

// Only the room is the page's: the peer names itself, and gives no seed.
const name = new URLSearchParams(location.search).get("room") ?? "lobby";

const program = Effect.scoped(
  Effect.gen(function* () {
    const room = yield* Room.join({
      relay: "wss://relay.example.com/rooms",
      room: name,
      me: crypto.randomUUID().slice(0, 8),
    });
    return yield* Driver.run(
      Effect.gen(function* () {
        const lobby = yield* Lobby.join(room, {
          channel: "match-1",
          players: 2,
          settings: Settings,
        });
        yield* lobby.set({ map: "dunes" }); // any peer may, and the last set wins
        yield* lobby.ready(); // ready for these settings, with whoever is here
        const start = yield* lobby.start; // { me, others, seed, settings }
        const session = yield* Session.make(Duel, { ...start, hz: 60 });
        return yield* lobby.connect(session);
      })
    );
  })
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

`Lobby.join(room, options)` opens a channel of its own in the room, and the lobby says what it has to say to the others on it. This peer is the room's `me`. `lobby.start` waits until each peer in the lobby is ready for the settings set last, when `players` lets that many play, and succeeds with what they agreed, in the words `Session.make` takes.

| Option | Default | What it does |
| --- | --- | --- |
| `channel` |  | The name of the lobby's channel in the room. Its session plays on the channel of this name with `"/session"` after it. Each match's lobby takes a name of its own |
| `players` |  | How many peers play: a whole number, or the fewest and the most, `{ min: 2, max: 4 }`. The game begins with whoever is in the lobby, when that many may play |
| `settings` | none | The schema of the game's settings. With one, the game begins only once a peer has set them. Without one, `start.settings` is `undefined` |
| `pick` | none | The schema of what each peer picks for itself, such as its hero. With one, the game begins only once every player has picked. Without one, each pick is `undefined` |

- A peer may set the settings at any time before the game begins, and the settings set last win, the same on every peer. A change of the settings takes back every peer's word that it is ready, so `lobby.ready()` is called again for the new ones.
- `lobby.members` lists who is in the lobby, and `lobby.waitingFor` who isn't ready for the settings set last. A peer that leaves is out of the lobby, and one that comes later takes the seat.
- Every peer gives a part of the seed, and the seed is a hash of every player's part and pick and the settings, so no one peer chooses it.
- A peer that joins a room whose game has begun without it fails with `Lobby.Full`, caught by its tag, `"LobbyFull"`.

## Begin with whoever is here

A game where a host opens the room and starts it takes a range of players, and its host calls `lobby.begin()`. The game begins at once with the peers in the lobby, the settings set last and what each player picked, ready or not, and every other peer's `lobby.start` succeeds with the same players, seed, settings and picks:

```ts
import { Lobby } from "@arcadekit/net";
import type { Room } from "@arcadekit/net";
import { Effect, Schema } from "effect";

const Settings = Schema.Struct({ map: Schema.String });
const Hero = Schema.Struct({ hero: Schema.Literals(["knight", "mage"]) });

export const host = (room: Room.Room) =>
  Effect.gen(function* () {
    const lobby = yield* Lobby.join(room, {
      channel: "match-1",
      players: { min: 2, max: 4 },
      settings: Settings,
      pick: Hero,
    });
    yield* lobby.set({ map: "dunes" });
    yield* lobby.pick({ hero: "knight" }); // each peer picks its own
    // Once the player presses Start, with two to four in the room.
    yield* lobby.begin();
    const start = yield* lobby.start;
    start.picks.get(room.me); // { hero: "knight" }
    return start;
  });
```

- `lobby.begin()` fails with `Lobby.Refused`, caught by its tag, `"LobbyRefused"`, when the lobby can't begin as it is. Its `reason` says why: `"too few"` or `"too many"` peers are in it, `"no settings"` for a game whose settings nobody has set, or `"no pick"` for a game that takes a pick a peer hasn't made.
- Any peer may begin, and the lobby has no host of its own: a game lets one peer begin, such as the one that opened the room. Two peers that begin in the moment a peer joins or leaves can begin with other players, and their sessions stop with `Drift.Unlike`.
- Once the game has begun, `lobby.begin()` does nothing.

## Pick each player's own

A value that is each player's, such as a hero or the name a player shows, is a pick. A game gives its schema as `pick`, each peer calls `lobby.pick(value)` for its own, and `lobby.picks` maps each peer in the lobby to what it picked, or to `undefined` while it hasn't. `start.picks` maps each player to its pick, the same on every peer.

- A peer may pick again at any time before the game begins, and its later pick stands for the earlier. A pick takes back no peer's word that it is ready.
- A pick travels in its JSON form, as the settings do.

## Show the lobby

The lobby reads what arrives every 20 milliseconds, from the moment the peer joins until the game begins, whether or not anything waits on `lobby.start`. `lobby.members`, `lobby.settings`, `lobby.picks` and `lobby.waitingFor` say what it read last. `lobby.changes` is a Stream of the room, `Lobby.Room`, which holds the four of them: the room now, then the room each time what one of them says changes:

```ts
import { Lobby } from "@arcadekit/net";
import type { Room } from "@arcadekit/net";
import { Effect, Stream } from "effect";

const list = document.querySelector("ul")!;

export const meet = (room: Room.Room) =>
  Effect.gen(function* () {
    const lobby = yield* Lobby.join(room, { channel: "match-1", players: 2 });
    yield* Effect.forkScoped(
      Stream.runForEach(lobby.changes, ({ members, waitingFor }) =>
        Effect.sync(() => {
          list.replaceChildren(
            ...members.map((name) => {
              const item = document.createElement("li");
              const ready = !waitingFor.includes(name);
              item.textContent = ready ? `${name}, ready` : name;
              return item;
            })
          );
        })
      )
    );
    return yield* lobby.start;
  });
```

- The Stream ends once the game has begun, or can't.
- A reader that falls behind gets the room as it is last, and none of the rooms between.

## Connect the session through the lobby

`lobby.connect(session)` opens the session's channel, named after the lobby's, and connects the session to it as `Session.connect` does. A peer that hears the last word begins a moment before the others, and a player whose session comes to the channel late is sent again what the others' sessions said before. `lobby.connect` dies for a session made from anything but the lobby's start.

## Play the next match in the same room

A room outlives its matches. Each match meets in a lobby with a channel of its own:

```ts
import { Lobby } from "@arcadekit/net";
import type { Room } from "@arcadekit/net";
import { Effect } from "effect";

// A lobby, and the session it connects, on channels named after the match.
const match = (room: Room.Room, name: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const lobby = yield* Lobby.join(room, { channel: name, players: 2 });
      return yield* lobby.start;
    })
  );

export const twice = (room: Room.Room) =>
  Effect.gen(function* () {
    yield* match(room, "match-1");
    yield* match(room, "match-2");
  });
```

A name is one conversation. A peer still in the first match, its lobby and session open, goes on speaking under that match's names, and a lobby of the second under the same name would hear it: it would begin with the first match's players, or fail with `Lobby.Full`.

## Bring the settings and picks into the game

The lobby is outside the game, so the game learns what the peers agreed from an [action](events-and-actions.md), as it learns anything from outside. Each peer issues one action with the settings and its own pick, before it connects its session:

```ts
import { Lobby, Session } from "@arcadekit/net";
import type { Room } from "@arcadekit/net";
import { Action, App, Field, Plugin, Seed, Singleton } from "arcadekit";
import { Effect, Schema } from "effect";

const Settings = Schema.Struct({ map: Schema.String });
const Kind = Schema.Literals(["knight", "mage"]);
type Kind = typeof Kind.Type;

// What the game holds of the lobby: the map, and each player's hero by name.
const Match = Singleton.define(
  "duel/Match",
  {
    map: Field.json<string>(""),
    heroes: Field.json<Readonly<Record<string, Kind>>>({}),
  },
  { map: "", heroes: {} }
);

class AlreadyIn extends Schema.TaggedError<AlreadyIn>()("AlreadyIn", {}) {}
const Join = Action.define("duel/Join", {
  payload: Schema.Struct({ map: Schema.String, hero: Kind }),
  error: AlreadyIn,
});
const join = Action.handler(Join, function* ({ hero, map }, { from = "" }) {
  const match = yield* Singleton.Write(Match);
  if (from in match.heroes) {
    return yield* AlreadyIn.make({});
  }
  match.map = map;
  match.heroes = { ...match.heroes, [from]: hero };
});
const Duel = App.define({
  plugins: [Plugin.make("duel/Rules", { handlers: [join] })],
});

export const play = (room: Room.Room) =>
  Effect.gen(function* () {
    const lobby = yield* Lobby.join(room, {
      channel: "match-1",
      players: 2,
      settings: Settings,
      pick: Schema.Struct({ hero: Kind }),
    });
    const { picks, seed, settings, ...peers } = yield* lobby.start;
    const session = yield* Session.make(Duel, { ...peers, hz: 60 }).pipe(
      Seed.withSeed(seed)
    );
    // This peer's own pick. Every peer applies every peer's.
    yield* session.app.enqueue(Join, {
      map: settings.map,
      hero: picks.get(peers.me)?.hero ?? "knight",
    });
    return yield* lobby.connect(session);
  });
```

Every peer applies each of these actions on the same tick, and the handler reads who issued one from `from`. The log holds them, so a [recording](replays.md) replays the game with nothing given beside it, and a save holds what the handlers wrote.

- Each peer issues its own pick and no other's. `from` is that peer's name on every peer, so no payload says whose hero it is.
- The lobby agreed on the settings, so every peer's action carries the same ones. The handler writes them each time, and the world is the same after the first.
- The actions apply on the game's first tick, or `delay` ticks later in a session with a `delay`. A game that must not play before every player is in keeps a [state](states.md) for it, such as `"choosing"`, and its handler enters `"playing"` once each player has joined.
- A plugin's `setup` runs before any action, so it can't spawn what depends on a pick. Spawn a player's hero in the handler, or in a hook of the state it enters.
- A game of one begins the same way, with `app.enqueue` on the app it made. See [use the app while it runs](running-a-game.md#use-the-app-while-it-runs).
- A [`Resource`](plugins.md#configure-a-plugin-with-a-resource) that a layer provides would reach a `setup`, but no recording holds it, and a replay would need the same layer again.

## What every peer agrees on

The game begins on every peer with the same names, seed, settings and picks, before its first tick, and the sessions check it as they check any game: peers with other names stop with `Drift.Unlike`, and peers with another seed, other settings or other picks with `Drift.Drifted` on the state they begin from. See [detecting drift](detecting-drift.md).

- A peer that joins or leaves in the moment the last player says it is ready can see the lobby otherwise than the others. A player says what it began with as it begins, and a peer that hears it begins with the same, or fails with `Lobby.Full` when it isn't among the players.
- A player says it again whenever a peer speaks in the lobby or joins the room, for as long as its connection is open. A peer that lost the first saying, because its socket or the player's dropped, begins once the two hear each other again, and doesn't wait in the lobby for a game that began.
- The lobby is outside the game. Nothing of it is in the world, a save or a replay. A game that uses its settings or picks [brings them in with an action](#bring-the-settings-and-picks-into-the-game).

## Read more

- [Sessions](sessions.md) and [rooms and relays](transports-and-relays.md).
- [`Lobby`](/reference/net/Lobby) and [`Message`](/reference/net/Message) in the API reference.
