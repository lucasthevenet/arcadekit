---
"arcadekit": patch
---

A view that feeds `h.cost` to `Quality.adaptive` now gives it the real average. A view also runs once per commit without drawing, where `h.cost` is 0, and those zeros used to count. At 60 ticks and 60 frames a second the average was half the real cost, so the resolution stayed too high.

`sample(0)` is skipped, and a view needs no change. A draw that is too short for the browser's clock reports a cost just above 0, so it still counts.
