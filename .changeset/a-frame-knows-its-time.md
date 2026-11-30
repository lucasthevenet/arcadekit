---
"arcadekit": minor
---

`Frame` has `time`, the real seconds since the first frame: the sum of every frame's `delta`, including this one's. An animation that runs on its own clock, such as a pulse or a spinning coin, reads it rather than keeping a sum of its own.
