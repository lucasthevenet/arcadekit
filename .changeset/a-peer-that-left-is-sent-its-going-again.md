---
"@arcadekit/net": patch
---

A peer that leaves a game a host orders, and is cut off as the turn that holds its going is on its way, is sent that turn again when it is back on its channel, with the turns before it that it hadn't said it has. Its `leave` then succeeds with true, two trips after it is back. Before, the host said nothing more to a peer it had let go, and a cut of one step at that moment made `leave` succeed with false after the peer's whole `awayFor`, though its going was on every other peer's turn.

The host keeps those turns for its own `awayFor` after the peer went, and a second at most beyond. After that the peer is one the host let go: it is told so, and its `leave` succeeds with false at once.
