---
"@arcadekit/net": minor
---

The lobby is a plugin of the game a host orders, and all it holds is in the game's world. `Lobby.plugin({ players, settings, pick })` makes it, typed from the two schemas, and the game lists it beside `View.plugin`. Who is in the lobby is who is in the game: it hears each peer come and go through `Session.Joined` and `Session.Left`, which it handles, and hands the game `Lobby.Joined` and `Lobby.Left`. A member issues `Party.Set`, `Party.Pick`, `Party.Ready` and `Party.Begin`, from its app or from its UI, each refused with `Lobby.Refused` and a `reason`. A match begins at the end of the tick whose actions leave every member ready for the settings set last, as many as `players` lets play, or once a member begins it with whoever is there. Each player then gives a part of the match's randomness. At the end of the tick the last part comes on, the lobby mixes the parts with a draw of the world's generator into the match's `seed`, seeds the generator with it, and asks for `"playing"` of `Lobby.Phase`, which the game enters on the next tick, the same on every peer. A player that goes while the parts come plays no part in the match, and once fewer than `players.min` are left, the lobby gathers again with those that were ready still ready. While a match plays, who plays doesn't change, and a player that goes keeps its pick until the match ends. The game ends a match by entering `"gathering"`, which takes back every word of ready and keeps the settings and the picks of the members.

A game begun from a save hears `Session.Resumed`: the host of a game `Session.alone` or `Session.host` begins with a `save` issues it from itself on its first tick, before its own `Session.Joined`, for a game that handles it, on every peer's turn and in the log. None of the players the save holds is in the game yet, and a handler takes their things away there, as on `Session.Left`, vanished. A peer that joins is sent a save and hears none, and no other peer can issue it. The lobby handles it as every member going, vanished: it keeps the settings, and the players of a match that plays and their picks until it ends.

`Party.Held` holds what the lobby holds, `Lobby.Holding`, with the tick the match `began` on. `Party.match(session)` says what the match began with, `Lobby.Begun`, once the peer is sure the game entered `"playing"` with it, on the tick after, so that a peer that runs ahead makes a match every peer orders from the players and seed its host orders. `Party.View` shows a UI `Lobby.Room` through its bridge. `Party.entry` and `Party.admit` refuse a peer that asks to come in past `players.max`, counting each peer they let in that hasn't come in yet, and, with `joinWhilePlaying: false`, while a match begins or plays. A host's own `admit` that checks a ticket checks it first and calls `Party.admit` last. With `leader: true`, the member in the lobby longest alone sets the settings and begins. A lobby's `name`, `"arcadekit/Lobby"` by default, names its singleton, actions and view, so two games of one program each have a lobby of their own.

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
- `lobby.members`, `lobby.settings`, `lobby.picks`, `lobby.waitingFor` and `lobby.changes` go: a UI reads `Party.View`, a `Lobby.Room`, with `ui.changes(Party.View)`.
- `Lobby.Lobby` is the plugin `Lobby.plugin` makes, over the schemas of the settings and the pick and over the lobby's name, `Lobby.Lobby<typeof Settings, typeof Hero>`. It was the lobby a peer joined, over their types.
- `Lobby.Room` is the view's value. It takes the pick's type with no default, lists `members` the one in the lobby longest first, holds `picks` as a record by name of each that picked, and gains `phase`, `leader`, `ready` and `players`.
- `lobby.connect` goes: the match plays in the game's own session. A match every peer orders is made with `Session.make` from what `Party.match` says it began with, and connected with `Session.connect` on a channel of its own.
- `Lobby.Full` goes: a host's `admit` refuses a peer with `Lobby.Refused`, `"too many"` or `"begun"`, which its `Session.join` fails with as `Session.JoinRefused`.
- `Lobby.Refused` is a `Schema.TaggedError` with more reasons: `"begun"`, `"not in the lobby"`, `"not the leader"` and `"not asked"` beside the four before.
- `Lobby.Options` takes `players`, `settings`, `pick`, `leader`, `joinWhilePlaying` and `name`, and no `channel`.
- The seed hashed outside the world goes: a match draws from the parts its players gave, with the world's own generator, so a recording replays it.

A relay forwards what it did, and need not be deployed again.
