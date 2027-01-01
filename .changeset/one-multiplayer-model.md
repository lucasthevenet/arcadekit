---
"arcadekit": minor
---

There is one multiplayer model: a room confirms the ticks of a match, and each page runs the whole match. `arcadekit/replication` was the second one, and it is gone, with `Replica.define` and `Session.replica`.

**Breaking**

- Nothing replaces it in this version. Every page holds the whole state of a match, so a match cannot hide anything from its players. Stay on the version you have if your game does.
- A transport of your own has to keep the order of its packets, lose none, and carry a `Uint8Array` as well as text.
- Peers speak wire version 25, so update pages and servers together.
