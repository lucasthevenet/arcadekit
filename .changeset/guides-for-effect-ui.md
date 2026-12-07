---
"arcadekit": patch
"@arcadekit/effect-ui": patch
---

The guides build a game's UI with Effect UI. `guides/ui.md` makes the bridge of the protocol with `Arcade.make`, puts the runs on a canvas with `Arcade.canvas`, reads views and events as Subscriptions and sends actions as Commands, plays a session on the canvas, and tests a page over a game the test steps with `layerOf`. It shows the bridge under them, `changes`, `events` and `send`, for a UI of another library. The guides that handed the app to `ready`, or a button to `runSync`, start the run with `Driver.start` and yield what they do with it, or run it in a Command: running a game, saving and loading, settings, input, sessions, replays, capturing and rewinding, and debugging. Testing a UI is a Scene of Effect UI's.
