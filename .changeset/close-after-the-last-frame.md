---
"arcadekit": patch
---

A surface that closes no longer draws one more frame on a renderer that is already gone. A display frame that came in while a page closed could still reach it, and `Pixi` and `Three` then had the browser report `INVALID_OPERATION`.
