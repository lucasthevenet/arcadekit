---
"arcadekit": minor
"@arcadekit/rapier": minor
---

Hear the contacts of a world with `Node.connect(world.heard(Physics2D.Contact), ...)`, or `Physics3D.Contact`, in the node that holds it. A body that is a node has the signals `entered` and `exited` instead. Remove the solver's `events` option and the implicit world event handlers.
