---
"arcadekit": patch
---

A node can end itself with `Node.free` in its own `make` again. And when the `make` of a node fails and whoever spawns it catches that, the game goes on as if the node had never been there.
