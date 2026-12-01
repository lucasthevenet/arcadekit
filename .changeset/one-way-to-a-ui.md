---
"arcadekit": minor
---

A game's UI reaches its runs one way: through the run's bridge, as Streams and Effects, which `@arcadekit/effect-ui` reads. The paths beside it are gone, and each removal breaks:

- `View.mount(game, mount)` is removed. A run's bridge is `run.ui`, which `Driver.start` hands back, and a test's is `game.ui`, which `Test.make` hands back.
- `View.Bridge`'s `subscribe` is removed. Read a view with `ui.changes(view)`, a Stream, and an event with `ui.events(event)`.
- `lobby.subscribe(listener)` is removed. Read the room with `lobby.changes`, a Stream of `Lobby.Room`.
- `Driver.run`'s `ready` and `Driver.ReadyOptions` are removed. Start the run with `Driver.start`, which hands back the app, then yield what you do with it: `yield* Save.autosave(run.app)`, `yield* Timeline.keep(run.app)`, then `yield* run.join`.
- `examples/page` has one UI, built with Effect UI, in place of its DOM and React UIs.
