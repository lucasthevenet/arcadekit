---
"arcadekit": patch
---

A room holds every axis that a machine sends to its range, from -1 to 1. A changed client could send any number, so a stick at 1000 moved a player 1,000 times as far as a stick at 1. A direction was already read as no longer than 1, and it still is.
