---
"arcadekit": minor
---

A game has settings: what differs from one run to the next besides its seed, such as the heroes picked, the players by seat, or whether it is the tutorial. `App.define({ plugins, settings: Schema })` takes their schema, a new run is given its own with `App.make(game, { seed, settings })`, as `Driver.run`, `Driver.start`, `Session.make` and `Test.make` take them too, and a plugin's setup, a system of any stage, an action's handler and a state's hook read them with `yield* App.Settings(Schema)`, typed by the schema. A game with settings doesn't compile without them, a game without settings takes none, and code that reads settings the game wasn't defined with, or a type they are not, leaves `App.Settings` among what `App.make` requires.

The world holds the settings, in the JSON form their schema writes, so the world's hash covers them, a rewind finds them as they were, and a save holds them: `App.make(game, { save })` and `Save.load` play with the settings the save holds, and refuse, as `Save.LoadRefused` with `"store changed"`, a save whose settings the game's schema doesn't take, or none for a game with settings. A recording made from a seed holds them beside it, `Replay.Origin`'s `settings`, so `Replay.verify` and `Replay.play` replay a run from its recording alone. A session's first message says them, as `Message.Made`'s `settings`, and peers made with other settings stop with `Drift.Unlike` before a tick, with `"settings"` in `differ`. A lobby's settings are the game's when the game is defined with the lobby's schema: `Session.make(Game, { ...start, hz })` gives them to the run.

A game without settings hashes, saves and records as it did.

**Breaking**

- A message's bytes change with its layout: a peer and a relay of an earlier arcadekit refuse a message of this one with `Message.Invalid`, `"not a message"`, and this one refuses theirs.
- `Session.make(Game, { ...start, hz })` with the start of a lobby that has settings doesn't compile for a game defined without them. Define the game with the lobby's schema as its `settings`.
