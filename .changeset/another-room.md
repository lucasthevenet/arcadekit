---
"arcadekit": patch
---

`Session.online` and `Session.replica` follow their `room`. When a scene named another room and the child had the same `key` or none, the tree stayed in the old room and never joined the new one. It now leaves the old room, joins the new one and starts what the views of the match had placed afresh. A `key` made from the room is no longer needed.

Two children of one scene in different rooms no longer need a `key` each. The path of such a child, as the inspector shows it, now ends in its room, as in `Lobby/Race:@harbor`.
