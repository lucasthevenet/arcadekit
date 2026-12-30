---
"@arcadekit/jolt": patch
---

Faults of 3D physics are gone.

- A fast body with `ccd` that hits something and bounces off in the same tick now sends its contact. Before, a bullet could hit a wall and nobody heard of it. A hit begins in the tick in which it happens, which can be one tick sooner than before.
- `castShape` no longer finds a body that the shape passes by. One in a thousand casts did, with a gap of up to 19 cm. `slide` and `ccd` use the same cast.
- A match that goes on from a checkpoint or after a rollback no longer goes apart from the others when fast bodies with `ccd` hit bodies that spin. It was rare: 1 of about 300 matches made for it.
- A fast body with `ccd` that spins no longer hangs beside a wall.
- A character that starts on a slope too steep to stand on slides down it. Before, it could hang there.

Bodies move a little differently, so **saves, checkpoints and replays of a 3D game from an earlier build do not load**: `Session.run` fails with `InvalidCheckpoint`.
