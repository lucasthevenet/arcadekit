---
"arcadekit": minor
---

`Driver.start(game, options)` starts a run and hands it back, for a UI that starts, pauses and stops runs of a game. It makes the app and runs it as `Driver.run` does, in a fiber of the scope it is started in, and succeeds with a `Driver.Running` once the app is made: `app`, `pause`, `resume`, `paused`, `stop` and `join`.

- A paused run asks for no frame, as when its tab is hidden: no tick, no input stage and no frame stage runs. On `resume`, the time it was paused doesn't count.
- Closing the scope stops the run as `stop` does: the loop stops and the app is closed.
- When a tick or a frame fails, the run closes its app, and `join` fails with what it failed with.
- Runs started in one scope run side by side, each with its own app and loop.

It takes the options of `Driver.run` but `ready`, and a session connected to its transport as `Driver.run` does. `guides/running-a-game.md` shows a title screen that starts, pauses and quits runs, and two games on one page, with what they share of the page's devices and sound.

Nothing breaks.
