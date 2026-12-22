---
"arcadekit": minor
---

A press or a player message whose frame reaches `SessionHost` after its tick was confirmed happens in the next open tick instead of being lost. It counts once, however often the link repeats the packet. What the frame held is still history. A link speaks only for ticks after it was served, and one peer can have at most a prediction window of late frames waiting.
