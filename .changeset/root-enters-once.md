---
"arcadekit": patch
---

What the root of a game does once, when a match begins, no longer runs again for a match that goes on. `Mode.enter` of its first mode and a timeline with `autoplay` ran again when a checkpoint was loaded and when an earlier tick was read.

The inspector no longer lists what the `make` of the root logs there, as with every other node that is made again.
