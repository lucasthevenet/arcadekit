---
"arcadekit": patch
---

A tick that changes little of a large model costs less. The engine used to check the whole model against its schema after every tick. Now it checks what the tick changed. The rest passed in an earlier tick and is frozen, so it still fits.

In a duel with a model of 4 kB, everything in a tick except the game's own rules took 43 µs and now takes 14 µs. A rollback that runs 12 ticks again took 540 µs and now takes 174 µs.

The same models are refused as before, with the same errors. A record, a union, a class, a list of plain values and a value with a check of its own are still checked whole when anything in them changes.
