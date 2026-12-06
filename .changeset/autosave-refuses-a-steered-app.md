---
"arcadekit": minor
---

`Save.autosave` refuses an app steered with `App.steer`, such as the app of a session of `@arcadekit/net`. Before, it accepted one and kept no save, with nothing logged: only the reins run a steered app's tick, and `reins.tick` runs nothing after it, since the code that holds them may run the same tick again.

The code that holds the reins keeps the game's saves itself: between two ticks it won't run again, it takes one with `Save.make(reins.app)` and keeps it with `Save.write`. A session's game stands on a final tick where `session.confirmed` is its app's `time.tick`.

**Breaking**

- `Save.autosave` takes an app with a `tick`, as `Save.load` and `Timeline.keep` do, so `Save.autosave(reins.app)` and `Save.autosave(session.app)` no longer compile. An app that `App.make`, `Driver.start` or `Test.make` made is taken as before.
- A steered app reached all the same dies with a message that says so. Its slots' status is `Off`, where it was `Unasked`.
