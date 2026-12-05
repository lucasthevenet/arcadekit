---
"arcadekit": minor
---

`Timeline.contents(moment)` gives what a game held at a moment `Timeline.capture` took, while the game stays where it is: its `tick`, its `entities`, its `singletons` and its `stores`, as `app.inspect()` gave them then. A time machine for a game, or a tool that shows a tick the game has left, reads a moment without going back to it. `Timeline.Contents` is its type.

- It reads the moment alone. The game plays on as it would have, with the same hash, contents and next ticks.
- It reads a moment of any app of the program, even one of a future that a rewind gave up.
- A `Field.transient` field isn't there, since a moment holds no copy of it.
- It throws for a moment that `Timeline.capture` didn't take.

"Capturing and rewinding" has a section, "Read a moment without going back", and "Debugging" one, "Inspect a tick the game has left".

Nothing breaks.
