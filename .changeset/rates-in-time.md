---
"arcadekit": patch
---

An `Audio.Sound` stays where it belongs when its `rate` changes. About one change in fifteen began one block late, and the clip was then up to 4 ms off until it ended. One that came back from silence then no longer matched one that had played on.
