---
"@arcadekit/net": minor
---

The lobby is a plugin of the game a host orders, and all it holds is in the game's world. `Lobby.plugin({ players, settings, pick })` makes it, typed from the two schemas, and the game lists it beside `View.plugin`. Who is in the lobby is who is in the game: it hears each peer come and go through `Session.Joined` and `Session.Left`, which it handles, and hands the game `Lobby.Joined` and `Lobby.Left`. A member issues `Party.Set`, `Party.Pick`, `Party.Ready` and `Party.Begin`, from its app or from its UI, each refused with `Lobby.Refused` and a `reason`. A match begins at the end of the tick whose actions leave every member ready for the settings set last, as many as `players` lets play, or once a member begins it with whoever is there. Each player then gives a part of the match's randomness, which the lobby mixes with a draw of the world's generator into the match's `seed`, and the game enters `"playing"` of `Lobby.Phase`, on the same tick on every peer. The game ends a match by entering `"gathering"`, which takes back every word of ready and keeps the settings and picks. `Party.Held` holds what the lobby holds, `Party.View` shows a UI `Lobby.Room` through its bridge, and `Party.entry` and `Party.admit` refuse a peer that asks to come in past `players.max`, and, with `joinWhilePlaying: false`, while a match plays. With `leader: true`, the member in the lobby longest alone sets the settings and begins. A program makes one lobby: a save names its singleton `"arcadekit/Lobby"`.

```ts
const Party = Lobby.plugin({
  players: { min: 2, max: 4 },
  settings: Schema.Struct({ map: Schema.String }),
  pick: Schema.Struct({ hero: Schema.String }),
});
const Arena = App.define({ plugins: [View.plugin, Party, Rules] });

const host = Effect.gen(function* () {
  const live = yield* Session.host(Arena, room, {
    channel: "arena",
    hz: 60,
    entry: Party.entry,
    admit: Party.admit,
  }).pipe(Seed.withSeed(1));
  yield* live.app.enqueue(Party.Ready);
});
```

**Breaking**: the lobby's own protocol goes, with nothing of it left on a channel:

- `Lobby.join(room, options)` goes: a game a host orders lists `Lobby.plugin(options)`, and its peers come in with `Session.host`, `Session.alone` and `Session.join`.
- The lobby's channel and its words go: its actions go on the game's turns.
- `lobby.set`, `lobby.pick`, `lobby.ready` and `lobby.begin` go: a peer issues `Party.Set`, `Party.Pick`, `Party.Ready` and `Party.Begin`.
- `lobby.start` and `Lobby.Start` go: a game spawns its match in a hook of entering `"playing"`, and reads `players`, `settings`, `picks` and `seed` from `Party.Held`.
- `lobby.members`, `lobby.settings`, `lobby.picks`, `lobby.waitingFor` and `lobby.changes` go: a UI reads `Party.View`, a `Lobby.Room`, with `ui.changes(Party.View)`. `Lobby.Room` is that view's value now.
- `lobby.connect` goes: the match plays in the game's own session. A match every peer orders is made with `Session.make` from what `Party.Held` holds, and connected with `Session.connect` on a channel of its own.
- `Lobby.Full` goes: a host's `admit` refuses a peer with `Lobby.Refused`, `"too many"` or `"begun"`, which its `Session.join` fails with as `Session.JoinRefused`.
- `Lobby.Refused` is a `Schema.TaggedError` with more reasons: `"begun"`, `"not in the lobby"`, `"not the leader"` and `"not asked"` beside the four before.
- `Lobby.Options` takes `players`, `settings`, `pick`, `leader` and `joinWhilePlaying`, and no `channel`.
- The seed hashed outside the world goes: a match draws from the parts its players gave, with the world's own generator, so a recording replays it.

A relay forwards what it did, and need not be deployed again.
