---
"arcadekit": minor
---

`SessionHost` gives every peer a bounded queue and a writer of its own, so one link that stops taking packets no longer holds up the match. `sendCapacity` sets how far a link may fall behind, 64 packets by default, and `inputBudget` how many packets one peer may send between two ticks, 32 by default. A peer the host gives up has its connection closed, so the page learns of it and can join again. `host.peers` reports `queued`.
