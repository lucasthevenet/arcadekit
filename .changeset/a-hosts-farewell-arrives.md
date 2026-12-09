---
"@arcadekit/net": patch
---

A room of a relay let go right after something was said sends all of it before its socket closes, so a host that leaves and lets its room go at once ends each peer with `Session.Dropped` on its farewell, instead of with `Session.AwayTooLong` its `awayFor` later.
