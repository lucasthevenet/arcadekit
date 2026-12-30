---
"arcadekit": minor
---

A checkpoint holds the `version` of the game that saved it, and so does every recording. A game of another version refuses both, and the error says which two versions they are. Before this, `Room.open` with `resume` went on with a match that was saved by other rules, though its documentation said that it would not.

Raise the `version` of `Node.simulation` when you change the rules. A match that was saved before the change does not go on after it.
