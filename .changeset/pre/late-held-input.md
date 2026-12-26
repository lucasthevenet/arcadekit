---
"arcadekit": patch
---

A player who lets go of a stick or a button on a slow link now stops. When every frame of a player came too late, the host kept repeating what the player held in the last frame that was in time, for the rest of the match. It now predicts the player from the newest frame it has, late or not. A tick that is already confirmed never changes, and a frame that is in time still counts from its own tick.
