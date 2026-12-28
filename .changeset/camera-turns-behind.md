---
"arcadekit": patch
---

A `Draw3D.Camera` with `smoothing` on a node that keeps turning now faces where the node faced that long ago, at any tick rate. It was a little too close before: with 200 milliseconds and a turn of 90 degrees per second it was 17.3 degrees behind at 60 ticks per second, and not 18. Its position was right already.
