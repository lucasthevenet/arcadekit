---
"arcadekit": patch
---

A tick tells the frame and input stages what it emitted before it drops the events every system has had its chance to read, not after. The events a queued action emits as a tick begins are among those dropped, so whoever reads them for the stages is told of them while they are still there. Nothing a game sees changes: the bus keeps its own list of what was emitted, so both orders tell the stages the same.
