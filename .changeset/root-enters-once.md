---
"arcadekit": patch
---

What the root of a game does once, when a match begins, no longer runs again for a match that goes on. `Mode.enter` of its first mode, a timeline with `autoplay` and the first value of `Known.reveal` ran again when a checkpoint was loaded, when an earlier tick was read and on each page of a game with `authority: "server"`. Such a page showed twice what `Mode.enter` had spawned.

The inspector no longer lists what the `make` of the root logs there, as with every other node that is made again.
