---
"arcadekit": minor
---

`Node.box(name, own, inside)` puts a part of a node into a box, such as shapes that move or fade together, without a class for it. `own` says what the box is, with `Node2D.place` or `Draw2D.item`, and `inside` adds what goes into it. State, handlers, timers and `Node.free` in there are still those of the node that writes it.
