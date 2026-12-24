---
"arcadekit": patch
---

A peer can no longer end a hosted match for everyone by sending input that needs more room in a commit than it took in its packet.

- The host measures a frame as it writes it again, not only as it arrived. A peer whose frame is longer than 65,536 characters that way, such as one full of `1e20`, loses its link. A frame that `arcadekit` wrote itself is as long as before.
- What a late frame pressed is no longer part of the predictions after it, so late frames cannot pile up from tick to tick.
- The host takes in one late frame per member each tick, over however many links the member sends them.
