---
"arcadekit": patch
---

A game that feeds the cost of its draws to `Quality.adaptive` now gives it the real average. The cost is 0 where nothing was drawn, and those zeros used to count, so the resolution stayed too high.

`sample(0)` is skipped, and your code needs no change. A draw that is too short for the browser's clock reports a cost just above 0, so it still counts.
