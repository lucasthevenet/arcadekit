---
"arcadekit": patch
---

What a player presses and says now reaches the game in the order in which they did it, also when a frame comes too late. Before, a message in a frame that was in time could overtake the one before it, so "take the sword" and "drop the sword" could change places. Over WebRTC, where the packets of a guest overtake each other, the room now waits for the older one.

The protocol of the wire has a new version, so a page and its room need the same release.
