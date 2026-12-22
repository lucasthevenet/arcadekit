---
"arcadekit": minor
---

Surface-relative pointer actions, typed models on a running session, and message bodies that survive the wire.

`Actions.pointer(axis, { surface: true })` and `Actions.press({ surface: true })` read where an event landed inside the canvas it landed on, in fractions of that canvas from its top left. A zone is a region of the page; a surface is the drawing the player aimed at, which is what picking a target under the cursor needs. The two cannot be combined on one source, because a zone and a surface measure from different corners.

`Running.model(Contract, key?)` reads the model of any scene in a session a page runs itself, typed by the contract it is given, so a hand-drawn page can read the tree without a view.

A message body that travelled in a frame is turned back into its message before a handler sees it. A body built inside the tree comes back unchanged, so a payload with a schema of its own now survives a recording, a replay and the network instead of arriving as plain JSON. A body that does not fit its schema is dropped, the same way on every peer, and the tick goes on: a single malformed packet from a peer must not end the match for everyone.
