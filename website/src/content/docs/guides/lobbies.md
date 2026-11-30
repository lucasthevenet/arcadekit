---
title: "Lobbies"
description: "A lobby is where the peers of a game meet before it begins. Learn how peers that know only a room agree on who plays, a seed and the game's settings, and start the same game."
---

A **lobby** is where the peers of a game meet before it begins. Peers that know only the room agree there on who plays, a seed and the game's settings, and each makes its [session](sessions.md) from what they agreed, so every peer begins the same game.

## Meet in a lobby

```ts
import { App, Driver, Plugin } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Lobby, Relay, Session, Transport } from "arcadekit/Net";
import { Effect, Schema } from "effect";

const Duel = App.define({ plugins: [Plugin.make("game/Game", {})] });
const Settings = Schema.Struct({ map: Schema.String });

// Only the room is the page's: the peer names itself, and gives no seed.
const room = new URLSearchParams(location.search).get("room") ?? "lobby";
const me = crypto.randomUUID().slice(0, 8);

const program = Driver.run(
  Effect.gen(function* () {
    const lobby = yield* Lobby.join({ me, players: 2, settings: Settings });
    yield* lobby.set({ map: "dunes" }); // any peer may, and the last set wins
    yield* lobby.ready(); // ready for these settings, with whoever is here
    const start = yield* lobby.start; // { me, others, seed, settings }
    const session = yield* Session.make(Duel, { ...start, hz: 60 });
    return yield* lobby.connect(session);
  })
).pipe(
  Effect.provide(
    Transport.layerWebSocket(
      Relay.address("wss://relay.example.com/rooms", { room, peer: me })
    )
  )
);

Browser.runMain(program, { target: document.querySelector("canvas")! });
```

`Lobby.join` listens on the program's transport, and the lobby says what it has to say to the others as a `Message.Aside`, which a relay passes on as it passes on a message. `lobby.start` waits until each peer in the lobby is ready for the settings set last, when `players` lets that many play, and succeeds with what they agreed, in the words `Session.make` takes.

| Option | Default | What it does |
| --- | --- | --- |
| `me` |  | This peer's name, as its transport gives it to the others |
| `players` |  | How many peers play: a whole number, or the fewest and the most, `{ min: 2, max: 4 }`. The game begins with whoever is in the lobby, when that many may play |
| `settings` | none | The schema of the game's settings. With one, the game begins only once a peer has set them. Without one, `start.settings` is `undefined` |

- A peer may set the settings at any time before the game begins, and the settings set last win, the same on every peer. A change of the settings takes back every peer's word that it is ready, so `lobby.ready()` is called again for the new ones.
- `lobby.members` lists who is in the lobby, and `lobby.waitingFor` who isn't ready for the settings set last. A peer that leaves is out of the lobby, and one that comes later takes the seat.
- Every peer gives a part of the seed, and the seed is a hash of every player's part and the settings, so no one peer chooses it.
- A peer that joins a room whose game has begun without it fails with `Lobby.Full`, caught by its tag, `"LobbyFull"`.

## Begin with whoever is here

A game where a host opens the room and starts it takes a range of players, and its host calls `lobby.begin()`. The game begins at once with the peers in the lobby and the settings set last, ready or not, and every other peer's `lobby.start` succeeds with the same players, seed and settings:

```ts
import { Lobby } from "arcadekit/Net";
import { Effect, Schema } from "effect";

const Settings = Schema.Struct({ map: Schema.String });

export const host = Effect.gen(function* () {
  const lobby = yield* Lobby.join({
    me: "ada",
    players: { min: 2, max: 4 },
    settings: Settings,
  });
  yield* lobby.set({ map: "dunes" });
  // Once the player presses Start, with two to four in the room.
  yield* lobby.begin();
  return yield* lobby.start;
});
```

- `lobby.begin()` fails with `Lobby.Refused`, caught by its tag, `"LobbyRefused"`, when the lobby can't begin as it is. Its `reason` says why: `"too few"` or `"too many"` peers are in it, or `"no settings"` for a game whose settings nobody has set.
- Any peer may begin, and the lobby has no host of its own: a game lets one peer begin, such as the one that opened the room. Two peers that begin in the moment a peer joins or leaves can begin with other players, and their sessions stop with `Drift.Unlike`.
- Once the game has begun, `lobby.begin()` does nothing.

## Show the lobby

The lobby reads what arrives every 20 milliseconds, from the moment the peer joins until the game begins, whether or not anything waits on `lobby.start`. `lobby.members`, `lobby.settings` and `lobby.waitingFor` say what it read last. `lobby.subscribe(listener)` calls the listener at once, then each time what one of them says changes, and returns a function that unsubscribes:

```ts
import { Lobby } from "arcadekit/Net";
import { Effect } from "effect";

const list = document.querySelector("ul")!;

export const meet = Effect.gen(function* () {
  const lobby = yield* Lobby.join({ me: "ada", players: 2 });
  const stop = lobby.subscribe(() => {
    list.replaceChildren(
      ...lobby.members.map((name) => {
        const item = document.createElement("li");
        const ready = !lobby.waitingFor.includes(name);
        item.textContent = ready ? `${name}, ready` : name;
        return item;
      })
    );
  });
  const start = yield* lobby.start;
  stop();
  return start;
});
```

- The listener is called no more once the game has begun.
- A listener that throws when the lobby changes makes `lobby.start` die with what it threw, after every other listener has been called. One that throws at once throws to the caller, and isn't subscribed.

## Connect the session through the lobby

`lobby.connect(session)` connects the session as `Transport.connect` does, over the lobby's own channel. It hands the session what the other players' sessions sent while this peer was still in the lobby, since a peer that hears the last word begins a moment before the others. A second `Transport.connect` on the program's transport would open a second socket under the same name, which a relay refuses with `Transport.Closed`. `lobby.connect` dies for a session made from anything but the lobby's start.

## What every peer agrees on

The game begins on every peer with the same names, seed and settings, before its first tick, and the sessions check it as they check any game: peers with other names stop with `Drift.Unlike`, and peers with another seed or other settings with `Drift.Drifted` on the state they begin from. See [detecting drift](detecting-drift.md).

- A peer that joins or leaves in the moment the last player says it is ready can see the lobby otherwise than the others. A player says what it began with as it begins, and a peer that hears it begins with the same, or fails with `Lobby.Full` when it isn't among the players.
- A player says it again whenever a peer speaks in the lobby or joins the room, for as long as its connection is open. A peer that lost the first saying, because its socket or the player's dropped, begins once the two hear each other again, and doesn't wait in the lobby for a game that began.
- The lobby is outside the game. Nothing of it is in the world, a save or a replay: a game that uses its settings builds them into the world as it begins, from `start.settings`.

## Read more

- [Sessions](sessions.md) and [transports and relays](transports-and-relays.md).
- [`Lobby`](/reference/arcadekit/Net/Lobby) and [`Message`](/reference/arcadekit/Net/Message) in the API reference.
