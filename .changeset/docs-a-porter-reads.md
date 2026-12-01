---
"arcadekit": patch
---

The doc comments of `Field.json` and `Random.int` say what cost a port from 0.7.0 time: a `json` field's object type is a type alias, since an interface has no index signature, and `int(min, max)` includes both ends, so 0.7.0's `int(n)` is `int(0, n - 1)`. Nothing breaks.
