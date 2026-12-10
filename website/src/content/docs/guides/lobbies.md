---
title: "Lobbies"
description: "A lobby is where the players of a game a host orders gather between matches. Learn how its plugin holds the settings, each player's pick and who is ready in the game's world, begins a match, refuses a join, and gives each match randomness of its own."
---

A **lobby** is where the players of a game a [host orders](sessions.md#let-one-peer-order-the-game) gather between matches: the game's settings, what each player picked, and who is ready. `Lobby.plugin` makes it a plugin of the game, and all it holds is in the game's world, so a save, a [recording](replays.md) and a peer that joins have it as they have any state. The game plays its matches in the same session, one after the other.

## Gather in a lobby

```ts title="party.ts"
import { Lobby } from "@arcadekit/net";
import { Action, App, Plugin, Singleton, State, View } from "arcadekit";
import { Schema } from "effect";

export const Party = Lobby.plugin({
  players: { min: 2, max: 4 },
  settings: Schema.Struct({ map: Schema.String }),
  pick: Schema.Struct({ hero: Schema.Literals(["knight", "mage"]) }),
});

// The match begins: spawn each player's hero on the map set last.
const Spawn = State.onEnter(
  Lobby.Phase,
  "playing",
  "arena/Spawn",
  function* () {
    const { players, picks, settings } = yield* Singleton.Read(Party.Held);
    for (const name of players) {
      console.log(`${name} plays a ${picks[name]?.hero} on ${settings?.map}`);
    }
  }
);

// The match is over: back to the lobby.
export const Over = Action.define("arena/Over");
const over = Action.handler(Over, function* () {
  (yield* State.Setter(Lobby.Phase)).set("gathering");
});

export const Arena = App.define({
  plugins: [
    View.plugin,
    Party,
    Plugin.make("arena/Rules", { systems: [Spawn], handlers: [over] }),
  ],
});
```

```ts
import { Room, Session } from "@arcadekit/net";
import { Seed } from "arcadekit";
import { Effect } from "effect";

import { Arena, Party } from "./party.ts";

const relay = "wss://relay.example.com/rooms";

export const host = Effect.gen(function* () {
  const live = yield* Session.alone(Arena, { me: "ada", hz: 60 }).pipe(
    Seed.withSeed(1)
  );
  yield* live.app.enqueue(Party.Set, { map: "dunes" });
  yield* live.app.enqueue(Party.Pick, { hero: "knight" });
  yield* live.app.enqueue(Party.Ready);
  const room = yield* Room.join({ relay, room: "blue", me: "ada" });
  yield* live.open(room, {
    channel: "arena",
    entry: Party.entry,
    admit: Party.admit,
  });
  return live;
});

export const friend = Effect.gen(function* () {
  const room = yield* Room.join({ relay, room: "blue", me: "grace" });
  const live = yield* Session.join(Arena, room, {
    channel: "arena",
    host: "ada",
    hz: 60,
    entry: Party.entry,
  });
  yield* live.app.enqueue(Party.Pick, { hero: "mage" });
  yield* live.app.enqueue(Party.Ready);
  return live;
});
```

Who is in the lobby is who is in the game. The host can start alone with `Session.alone` and open the game on a room later, or begin on a room already open with `Session.host`. The lobby hears each peer come and go through `Session.Joined` and `Session.Left`, on the same tick on every peer, and a member's peer issues the lobby's actions as it issues any: from its app, or from its UI through the bridge.

| Option | Default | What it does |
| --- | --- | --- |
| `players` |  | How many peers play a match: a whole number from 1, or the fewest and the most, `{ min: 2, max: 4 }`. A match begins with every member, once that many may play |
| `settings` | none | The schema of the game's settings. With one, a match begins only once a member has set them. Without one, the settings are `undefined` |
| `pick` | none | The schema of what each member picks for itself. With one, a match begins only once every member has picked. Without one, each pick is `undefined` |
| `leader` | `false` | Whether only the leader, the member in the lobby longest, sets the settings and begins a match |
| `joinWhilePlaying` | `true` | Whether a peer may come in while a match begins or plays. See [refuse a join](#refuse-a-join) |
| `name` | `"arcadekit/Lobby"` | What the lobby names its singleton, its actions and its view from |

- `Party.Held` is the singleton of what the lobby holds: `members`, the one in the lobby longest first, `settings`, `picks` by name, `ready`, `players`, and the match's `seed` and the tick it `began` on, 0 while no match plays. `parts` and `since` are the lobby's own. A system reads it as it reads any singleton, `yield* Singleton.Read(Party.Held)`.
- A member that sets the settings takes back every member's word that it is ready, its own too, so each says `Party.Ready` again for the new ones. A pick takes back none.
- The game hears who comes and goes as the events `Lobby.Joined` and `Lobby.Left`. The lobby handles `Session.Joined`, `Session.Left` and `Session.Resumed` itself, and an action has one handler, so a game with a lobby gives them none of its own.
- A game begun from a save goes on with the lobby the save holds, and none of its members is in the game yet. On `Session.Resumed` each member goes, vanished, as on `Session.Left`, and the game hears `Lobby.Left` from each. While the lobby gathers or the parts come, each goes from the players, the parts, the picks and the ready. While a match plays, its players and their picks stay until it ends, and the picks of those not back by then go. The settings stay. The host's own `Session.Joined` then makes it a member again, with no pick and no word of ready while the lobby gathers, so the player of a game saved alone picks again. Each other peer comes in as a newcomer, under the name it had or another. A match that played as the save was taken plays on with players that may never come back: with `joinWhilePlaying: false` only they come in until the game ends that match, so the game ends it itself when it sees they are gone.
- The game lists `View.plugin` beside the lobby, which shows a UI the lobby. Without it, the game's type says it needs `View.Port`.
- A save, and a peer that joins, find what the world holds by its name. A program of two games, each with a lobby of its own settings or picks, gives each a `name`: `"race/Lobby"` makes `Race.Set` the action `"race/Lobby.Set"`. Every lobby shares `Lobby.Phase`, `Lobby.Joined` and `Lobby.Left`, which are the same in every game, and a game has one lobby, since the lobby handles `Session.Joined`.

## Begin a match

A match begins at the end of the tick whose actions leave every member ready for the settings set last, as many as `players` lets play, the settings set when the game takes them, and a pick from each member when it takes one. Then each player gives its part of the match's randomness, which the lobby draws and sends for it. At the end of the tick the last part comes on, the lobby seeds the world's generator from the parts and asks for `"playing"` of `Lobby.Phase`, and the game enters it at the start of the next tick, the same on every peer.

- The game spawns the match in a hook of entering `"playing"`, runs its match's systems while it is, `System.runIf(State.is(Lobby.Phase, "playing"))`, and ends the match by entering `"gathering"` again, as it enters any [state](states.md).
- Who plays is fixed as the match begins, `players`. A peer that comes in on the tick the last member says it is ready holds the match back, since it isn't ready. One that comes in after is a member, and plays the next match.
- A player that goes while the parts come plays no part in the match, which begins with the others. If it comes back, it is a member, and plays the next.
- Once fewer than `players.min` are left of those asked, no match begins. The lobby gathers again, with those that were ready still ready, and a player's view goes from `"starting"` back to `"gathering"`, waiting for the members that aren't ready. The next match asks each player for a new part.
- While a match plays, who plays doesn't change, and each player has a pick in a game that takes one. A player that goes stays in `players`, with its pick, until the match ends: the game hears it go as `Lobby.Left`, and takes its things from the match or puts a bot in its place.
- While a match begins or plays, the lobby refuses `Party.Set`, `Party.Pick`, `Party.Ready` and `Party.Begin`, with `Lobby.Refused`.

## Begin with whoever is here

A game where one player starts the match, ready or not, has it issue `Party.Begin`. The match begins with every member, at once:

```ts
import { Action } from "arcadekit";
import type { View } from "arcadekit";
import { Effect, Stream } from "effect";

import { Party } from "./party.ts";

const status = document.querySelector("output")!;

// The page's Start button, and why the lobby refused it, if it did.
export const start = (ui: View.Bridge<typeof Party.Begin>) =>
  Effect.gen(function* () {
    yield* Effect.forkScoped(
      Stream.runForEach(ui.events(Action.rejected(Party.Begin)), ({ error }) =>
        Effect.sync(() => {
          status.textContent = `Not yet: ${error.reason}`;
        })
      )
    );
    yield* ui.send(Party.Begin);
  });
```

`Party.Begin` is refused with `Lobby.Refused` when the lobby can't begin as it is. Its `reason` says why:

| `reason` | Why |
| --- | --- |
| `"too few"`, `"too many"` | That many members can't play a match |
| `"no settings"` | Nobody has set the settings of a game that takes them |
| `"no pick"` | A member hasn't picked, in a game that takes a pick |
| `"begun"` | A match has begun, or its parts are being given |
| `"not in the lobby"` | The action came from a peer that isn't a member: a server, or one that watches |
| `"not the leader"` | A member that isn't the leader set the settings or began, with `leader: true` |
| `"not asked"` | A part came that the lobby asked nobody for |

With `leader: true`, only the member in the lobby longest sets the settings and begins. Any member picks and says it is ready. When the leader goes, the member in it longest after it leads.

## Show the lobby

`Party.View` is a [view](ui.md) of `Lobby.Room`: `phase`, `"gathering"`, `"starting"` while the players give their parts, or `"playing"`; `members`, `leader`, `settings`, `picks`, `ready`, `players`, and `waitingFor`, the members that aren't ready while it gathers and the players that haven't given their part while it starts. A UI reads it through its bridge:

```ts
import { Room, Session } from "@arcadekit/net";
import { Driver } from "arcadekit";
import { Effect, Stream } from "effect";

import { Arena, Party } from "./party.ts";

const list = document.querySelector("ul")!;

export const page = Effect.gen(function* () {
  const run = yield* Driver.start(
    Effect.gen(function* () {
      const room = yield* Room.join({
        relay: "wss://relay.example.com/rooms",
        room: "blue",
        me: "grace",
      });
      return yield* Session.join(Arena, room, {
        channel: "arena",
        host: "ada",
        hz: 60,
        entry: Party.entry,
      });
    })
  );
  // A session's bridge, for a game that lists View.plugin.
  const ui = run.ui!;
  yield* Effect.forkScoped(
    Stream.runForEach(ui.changes(Party.View), ({ members, waitingFor }) =>
      Effect.sync(() => {
        list.replaceChildren(
          ...members.map((name) => {
            const item = document.createElement("li");
            item.textContent = waitingFor.includes(name)
              ? name
              : `${name}, ready`;
            return item;
          })
        );
      })
    )
  );
  yield* ui.send(Party.Ready);
});
```

A peer that comes in reads the lobby from its save, as it reads the rest of the world: it is shown the settings, the picks and who is ready on its first frame, though no action of the lobby reached it.

## Refuse a join

`Party.entry` and `Party.admit`, given to `Session.host` or to `open` of a game `Session.alone` began, refuse a peer that asks to come in once the lobby holds `players.max` members, with `Lobby.Refused` and `"too many"`. They count each peer they let in that the world doesn't hold yet, so of peers that ask together, as many come in as there are places, and a place one never takes, or leaves, is free again. The peer gives `Party.entry` to `Session.join`, which fails with `Session.JoinRefused` whose `refusal` is that `Lobby.Refused`:

```ts
import { Session } from "@arcadekit/net";
import type { Room } from "@arcadekit/net";
import { Effect } from "effect";

import { Arena, Party } from "./party.ts";

const banner = document.querySelector("output")!;

export const join = (room: Room.Room) =>
  Session.join(Arena, room, {
    channel: "arena",
    host: "ada",
    hz: 60,
    entry: Party.entry,
  }).pipe(
    Effect.tapErrorTag("SessionJoinRefused", ({ refusal }) =>
      Effect.sync(() => {
        // "too many", or "begun" while a match begins or plays.
        banner.textContent = `The party said no: ${refusal?.reason ?? "no reason"}`;
      })
    )
  );
```

- A peer that comes to watch is let in, and is in the lobby for nobody.
- A peer may come in while a match begins or plays, by default: it is a member of the lobby, sees the match as every peer does, and plays the next. With `joinWhilePlaying: false`, `admit` refuses it then with `"begun"`, so a party stays the players of its match. A player of the match that comes back under its name, after its page crashed, is let in either way.
- A host's own `admit` that does more, such as check a ticket, calls `Party.admit` from it, last: what is slow or may refuse goes first. `Party.admit` holds the peer's place from then until it comes in, and an `admit` that calls it and then waits lets the peer in once its place is no longer held, past `players.max`. Calling `Party.admit` before the slow part as well refuses a peer at once while the lobby is full, and holds the place for the tick the peer asked on and the next. A peer whose slow part ends in those two ticks is refused with `"too many"`, though the peer the place was held for may never take it.

## Play the next match

The game ends a match by entering `"gathering"`. Coming back takes back every member's word that it is ready, keeps the settings and the picks of the members, and lets go of who played and of the picks of those that went: the next match begins as the first did, with whoever is in the lobby then. A game that counts its matches counts them in a singleton of its own.

A game played alone, with `Session.alone`, gathers too: its player is the lobby's one member, and a game of `players: { min: 2, max: 4 }` waits for a friend. Once the game is [opened](sessions.md#play-alone-then-let-a-friend-in) with `Party.entry` and `Party.admit`, a friend joins, sees the lobby, and the two begin a match.

## A match's randomness

Each player gives a part of its match's randomness, 32 bits of its own `SecureRandom`, or of the platform's, as the match begins. The lobby mixes the parts with a draw of the world's own generator and seeds the world's generator with them, so every system that draws with `Random` in the match draws from what every player gave. The seed is `Party.Held`'s `seed`.

- The lobby seeds the generator in its own system, at the end of the tick the last part came on. The systems that run after it on that tick, and every system on the ticks after, draw from the match's seed, from before the game enters `"playing"`.
- Two matches with the same parts draw differently, since the world's generator has drawn on between them.
- A recording holds the parts, so it replays the match as it was.
- With a host that orders, the last player to give its part has seen the others'. A host stamps who issued each action, so it can give any part it likes in any player's name, whether it plays or not, and every peer checks every action but none can check where a part came from. A match's randomness is as fair as its host.

## A game every peer orders

The lobby is a plugin of a game a host orders: in a game every peer orders, `Session.make`, nobody joins, so the lobby has no member. A game whose matches every peer orders gathers in a game a host orders, and each program makes the match from what `Party.match` says it began with, on a channel of its own in the same room:

```ts
import { Session } from "@arcadekit/net";
import type { Lobby, Room } from "@arcadekit/net";
import { App, Seed } from "arcadekit";
import { Effect } from "effect";

import { Party } from "./party.ts";

const Duel = App.define({});

let made = 0;

// After each tick of `lobby`, the session the players gathered in: the
// match, the first time this peer is sure of it.
export const next = (lobby: Lobby.Running, room: Room.Room) =>
  Effect.gen(function* () {
    const begun = yield* Party.match(lobby);
    if (begun === undefined || begun.began === made) {
      return undefined;
    }
    made = begun.began;
    const session = yield* Session.make(Duel, {
      me: room.me,
      others: begun.players.filter((one) => one !== room.me),
      hz: 60,
    }).pipe(Seed.withSeed(begun.seed));
    return yield* Session.connect(session, room, {
      channel: `match-${begun.began}`,
    });
  });
```

A peer that joins runs ahead of its host, by `ahead` ticks, and its world is what it predicts: it may enter `"playing"` with players and a seed its host orders otherwise, and take them back. `Party.match` reads the session's `confirmed` too, and says what the match began with only once this peer is sure the game entered `"playing"` with it, on the tick after the one it began on: on the host once it has run that tick, and on a peer once that tick is final. Till then an action on that tick may keep the game from entering, and the lobby begins the match again from another seed. So every peer makes the match from the same players and seed, on a channel named by the tick it began on, since a peer still in the last match goes on speaking on its own. The lobby's game sits in `"playing"` until a peer ends the match there, and the next match is made from another seed.

## Read more

- [Flows](flows.md), [rooms](rooms.md), [sessions](sessions.md), [states](states.md), and [UI](ui.md).
- [`examples/party`](../../../../../examples/party): a party of two whose leader asks a stub matchmaker for each match the lobby begins, says where it plays as state of the game, and gathers the party again once it is over.
- [`Lobby`](/reference/net/Lobby) in the API reference.
