---
"arcadekit": minor
---

`Timeline.difference(before, after)` gives what a game held at one moment `Timeline.capture` took and not at another, while the game stays where it is: the `tick` of each, the entities `added` and `removed`, each with its components, the entities `changed`, each with the components that differ as `{ before, after }`, the `singletons` that differ and the `stores` that differ. Each part is as `Timeline.contents` shows it at its moment. A time machine for a game, or a tool that steps from one tick to the next, shows what a tick changed without reading the whole game twice. `Timeline.Difference` and `Timeline.Change` are its types.

- Either moment may be the earlier, and the two may be of two futures of the game, one of which a rewind gave up.
- An entity is its id, its generation with it: a slot freed and used again is one entity removed and another added.
- A difference is of what `Timeline.contents` shows of each moment, and two values differ where the hash tells them apart: every NaN is the same, and 0 is apart from -0. A `Field.transient` field is never part of it. The hash also covers the random generator's state, the ids to come and whether a singleton was written, which a difference doesn't list. A difference lists a singleton from the game's first read of it, and a store whose save differs, even one the hash leaves out, such as `arcadekit/changes`.
- It costs what changed between the two moments. It reads nothing of a component's columns, a sparse set, a singleton or a store that the two share, and of a table they share only its ids, up to one pass over the ids of the game, when a sparse component differs of an entity in one.
- It reads the two moments alone. The game plays on as it would have, with the same hash, contents and next ticks.
- It throws for a moment that `Timeline.capture` didn't take, and for moments of two apps.

"Capturing and rewinding" has a section, "See what changed between two moments", "Debugging" shows it in its section "Inspect a tick the game has left", and "Performance" gives its cost.

Nothing breaks.
