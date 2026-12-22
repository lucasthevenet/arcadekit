---
"arcadekit": minor
---

A `Policy` of a session in a tree or on a `SessionHost` runs beside the ticks, so a slow request no longer stops the game. Its answer enters whichever tick comes next. A policy that fails stops the match, and so does one that falls 64 events behind. A session you drive by hand still waits for its policies unless you pass `tick` a scope to run them in.

`Session.run(...)` reads a node with `model(scene)` and `world(scene)`, and `send` takes the scene itself. A replay position has the same two reads.

`Replay.verifySession` fails with the first scene and field a recording no longer reaches, and `Replay.diffSession` finds the first tick at which two recordings part.

`Session.local({ frozen })` is live, so a tree pauses its own game by changing one field of its model.

A session with no peers no longer fingerprints its state every 60 ticks, which cost a whole checkpoint. With 100,000 moving entities that tick took over half a second.
