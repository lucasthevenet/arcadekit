---
"arcadekit": patch
---

A room of a game with `authority: "server"` logs a warning when it begins with a `seed`, because players can guess a number and learn from it what the game hides. Leave it out outside of tests. Then the room makes a secret of its own, as before.
