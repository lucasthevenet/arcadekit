---
"arcadekit": patch
---

`Browser.run` and `Browser.drive` log every failure that ends a page, with the chain of its causes. A missing asset and a renderer that the machine does not have used to leave a black page and an empty console under `Effect.runFork`. They are still typed errors for the page to handle.
