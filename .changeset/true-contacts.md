---
"@arcadekit/jolt": minor
---

Contacts and landings are told when they happen, and only then:

- A body that sleeps on the floor and is hit by a fast one no longer parts from the floor and touches it again.
- A kinematic body that moves over a floor of tiles with a small gap no longer touches the corners of the tiles.
- A body with a new `definition` goes on touching what it still touches, without `exited` and `entered`. It starts anew when it becomes a sensor or stops being one.
- The normals of `frame.manifolds` are right in the tick in which a fast body that spins is hit.
- `slide` and `moveCharacter` say `grounded` when the character meets the ground, and no longer up to 5 cm above it in a fall. On a lift that goes down it keeps standing where it said `false` on most ticks.

Bodies move as before, but the bytes of a world hold more, so **saves, checkpoints and replays of a game with physics from an earlier build do not load**: `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before.
