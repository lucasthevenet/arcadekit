---
"arcadekit": patch
"@arcadekit/effect-ui": patch
---

The guides build a game's UI with Effect UI. `guides/ui.md` puts the runs on a canvas with `Arcade.Canvas`, reads views and events as Subscriptions and sends actions as Commands, and shows the bridge under them, `changes`, `events` and `send`, for a UI of another library. The guides that handed the app to `ready`, or a button to `runSync`, start the run with `Driver.start` and yield what they do with it, or run it in a Command: running a game, saving and loading, settings, input, sessions, replays, capturing and rewinding, and debugging. Testing a UI is a Scene of Effect UI's.
