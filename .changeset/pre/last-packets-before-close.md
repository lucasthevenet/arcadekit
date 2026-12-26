---
"arcadekit": patch
---

A `Transport.webSocket` or `Transport.connect` link that the other end closes still delivers the packets that had arrived, and then fails with `closed`. Before, it threw away those not yet read, so a client could miss the last confirmed ticks of a match.
