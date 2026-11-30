---
"arcadekit": minor
---

A relation's `target` and the terms of a query offer a game only the members it reads. `TargetField` has no `_target`, and a query's terms have no `_reads`, `_maybe` or `_watched`: each mark is kept under a key that no game can name, and an editor doesn't offer it. What each mark does is the same.

**Breaking**

- A type that read one of these members no longer compiles.
