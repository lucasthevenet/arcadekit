---
"arcadekit": minor
---

A frame or an input system reads who plays at this machine with `yield* Me`, to draw the game from that player's point of view, such as a camera that follows the player's own hero. In a session it is the session's `me`. In an app that no session steps it is `undefined`, the `from` of an action that the app issued itself, so a game that marks each player's things with the `from` of the action that made them finds the player's own by `Me` alone and online. A system of the tick, an action's handler, a state's hook or a plugin's setup that requires `Me` doesn't compile, since each peer has its own and every peer runs the same tick.

Nothing breaks. `Services.BuiltIn` includes `Me`, which the app provides to its frame and input stages.
