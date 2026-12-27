---
"arcadekit": minor
---

A page knows which of its own state it has set because of a prediction. `Node.confirmed(alarm.get)` fails for such state and names the node, where it would have passed a hit that never was for one that every machine agrees on. This holds for whatever a handler of a predicted signal or a process that reads a prediction sets, adds or starts: state, modes, timers, tweens, the members of a group and the rows of `Node.each`. Set it from `signal.confirmed`, `match.read` or `Node.confirmed(value)` instead, in a handler or a process that asks for nothing predicted.

`Node.confirmed(Node.leaving)` is false until every machine agrees that the game node is gone.
