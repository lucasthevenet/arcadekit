---
"arcadekit": patch
---

A view of a scene two or more levels below the root of a session now sees that session. Its `h.tick` was the tick of the page, its `h.actions` never showed a press, and a renderer drew it without smoothing. A choice that only such a deep scene lists in its `input` now reaches the session too. It used to be dropped.
